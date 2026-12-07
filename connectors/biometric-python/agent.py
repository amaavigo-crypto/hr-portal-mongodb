"""Managed attendance agent. Only outbound HTTPS; no local listener or fingerprint templates."""
import ctypes, ctypes.wintypes as wt, datetime as dt, hashlib, ipaddress, json, os, re, secrets, sqlite3, subprocess, sys, time, urllib.request, urllib.error
from pathlib import Path
from zoneinfo import ZoneInfo
ROOT=Path(os.environ.get("LOCALAPPDATA",str(Path.home())))/"AmaavigoBiometric"
ROOT.mkdir(parents=True,exist_ok=True)
CFG=ROOT/"pairing.dpapi"
IST=ZoneInfo("Asia/Kolkata")
UTC=dt.timezone.utc

class Blob(ctypes.Structure):
    _fields_=[("cbData",wt.DWORD),("pbData",ctypes.POINTER(ctypes.c_ubyte))]
def protect(data, decrypt=False):
    src=ctypes.create_string_buffer(data)
    b=Blob(len(data),ctypes.cast(src,ctypes.POINTER(ctypes.c_ubyte)))
    out=Blob()
    fn=ctypes.windll.crypt32.CryptUnprotectData if decrypt else ctypes.windll.crypt32.CryptProtectData
    fn.restype=wt.BOOL
    fn.argtypes=[ctypes.POINTER(Blob),ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,ctypes.c_void_p,wt.DWORD,ctypes.POINTER(Blob)]
    ctypes.windll.kernel32.LocalFree.argtypes=[ctypes.c_void_p]
    ctypes.windll.kernel32.LocalFree.restype=ctypes.c_void_p
    if not fn(ctypes.byref(b),None,None,None,None,1,ctypes.byref(out)):
        raise OSError("Windows credential protection failed")
    try: return ctypes.string_at(out.pbData,out.cbData)
    finally: ctypes.windll.kernel32.LocalFree(out.pbData)
def load():
    return json.loads(protect(CFG.read_bytes(),True))
def save(v):
    tmp=CFG.with_suffix(".tmp")
    tmp.write_bytes(protect(json.dumps(v).encode()))
    os.replace(tmp,CFG)
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None
opener=urllib.request.build_opener(NoRedirect())
def origin(url):
    from urllib.parse import urlsplit
    u=urlsplit(url.strip())
    if u.scheme!="https" or not u.hostname or u.username or u.password or u.path not in ("","/") or u.query or u.fragment: raise ValueError("Enter an HTTPS portal URL only")
    return "https://"+u.netloc
def api(c,action,body,auth=True):
    headers={"Content-Type":"application/json"}
    if auth: headers["x-api-key"]=c["key"]
    req=urllib.request.Request(c["url"]+"/api/leave/"+action,json.dumps(body).encode(),headers,method="POST")
    try:
        with opener.open(req,timeout=120) as r: result=json.load(r)
    except urllib.error.HTTPError as e: raise RuntimeError("Portal rejected request (HTTP %s)"%e.code) from None
    if not result.get("success"): raise RuntimeError("Portal did not acknowledge request")
    return result
def pair(url,code):
    url=origin(url);code=code.strip()
    if not re.fullmatch(r"pair_[a-f0-9]{48}",code): raise ValueError("Invalid pairing code")
    if CFG.exists():
        c=load()
        if c.get("pending")!=code or c["url"]!=url: raise ValueError("This installation already has a different pairing. Contact HR before resetting it.")
    else:
        c={"url":url,"key":"atk_"+secrets.token_hex(24),"pending":code};save(c)
    api(c,"biometric-agent-claim",{"code":code,"keyHash":hashlib.sha256(c["key"].encode()).hexdigest()},False)
    c.pop("pending",None);save(c)
def settings(c,state="online"):
    s=api(c,"biometric-agent-poll",{"state":state})["config"]
    ip=ipaddress.IPv4Address(s["ip"])
    if not any(ip in ipaddress.IPv4Network(n) for n in ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16")): raise ValueError("Private office address required")
    if not 1<=int(s["port"])<=65535 or int(s["interval"]) not in (5,15,30,60) or not 1<=int(s["days"])<=90: raise ValueError("Invalid remote configuration")
    return s
def db(c):
    f=ROOT/("queue-"+hashlib.sha256(c["key"].encode()).hexdigest()[:16]+".sqlite")
    d=sqlite3.connect(f)
    d.execute("CREATE TABLE IF NOT EXISTS scans (id TEXT PRIMARY KEY, user TEXT NOT NULL, at TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0)")
    return d
def read_device(s):
    from zk import ZK
    conn=ZK(s["ip"],port=int(s["port"]),timeout=30,force_udp=False,ommit_ping=True).connect()
    try:
        users=[{"userId":str(u.user_id),"name":str(u.name or "").strip()[:120]} for u in conn.get_users()]
        logs=conn.get_attendance()
        return users,logs
    finally: conn.disconnect()
def sync(c,s):
    users,logs=read_device(s)
    cutoff=dt.datetime.now(UTC)-dt.timedelta(days=int(s["days"]))
    future=dt.datetime.now(UTC)+dt.timedelta(minutes=5)
    rows=[]
    for l in logs:
        stamp=l.timestamp.replace(tzinfo=IST).astimezone(UTC)
        if stamp>future: raise ValueError("Device clock ahead; check time")
        if stamp<cutoff: continue
        at=stamp.isoformat(timespec="milliseconds").replace("+00:00","Z")
        uid=str(l.user_id)
        if not uid: raise ValueError("Empty device user ID")
        rows.append((hashlib.sha256(json.dumps([uid,at]).encode()).hexdigest(),uid,at))
    with db(c) as d:
        d.executemany("INSERT OR IGNORE INTO scans(id,user,at) VALUES (?,?,?)",rows)
        d.commit()
        # Register users only after the complete batch has been sent; retry pending scans after outages.
        while True:
            batch=d.execute("SELECT id,user,at FROM scans WHERE sent=0 ORDER BY at LIMIT 250").fetchall()
            if not batch: break
            reply=api(c,"biometric-ingest",{"logs":[{"userId":u,"at":a} for _,u,a in batch]})
            if reply.get("accepted")!=len(batch): raise RuntimeError("Incomplete acknowledgement")
            d.executemany("UPDATE scans SET sent=1 WHERE id=?",[(i,) for i,_,_ in batch]);d.commit()
        d.execute("DELETE FROM scans WHERE sent=1 AND at<?",(cutoff.isoformat(timespec="milliseconds").replace("+00:00","Z"),))
    api(c,"biometric-ingest",{"complete":True,"users":users})
def run():
    # Mutex prevents concurrent local readers under the same Windows user session.
    ctypes.windll.kernel32.CreateMutexW.restype=wt.HANDLE
    ctypes.windll.kernel32.CreateMutexW.argtypes=[ctypes.c_void_p,wt.BOOL,wt.LPCWSTR]
    lock=ctypes.windll.kernel32.CreateMutexW(None,False,"Local\\AmaavigoBiometricAgent")
    if not lock or ctypes.windll.kernel32.GetLastError()==183: return
    c=load()
    if c.get("pending"): return
    last=0; old=None; state="online"
    while True:
        try:
            s=settings(c,state)
            now=time.monotonic()
            if not last or s!=old or now-last>=int(s["interval"])*60:
                settings(c,"reading")
                sync(c,s);last=time.monotonic();old=s;state="online"
                settings(c,state)
        except Exception as e:
            state="error"
            try:
                f=ROOT/"agent.log"
                if f.exists() and f.stat().st_size>100000: f.unlink()
                with f.open("a",encoding="utf-8") as log: log.write(dt.datetime.now(UTC).isoformat()+" "+type(e).__name__+" "+str(e).replace(c["key"],"[redacted]")[:300]+"\n")
            except OSError: pass
            # Retry the next heartbeat, keep any unacknowledged scans in SQLite.
        time.sleep(60)
def startup():
    if not getattr(sys,"frozen",False): raise RuntimeError("Use the packaged Windows executable")
    exe=Path(sys.executable).resolve()
    target=ROOT/"AmaavigoBiometric.exe"
    if exe!=target:
        import shutil
        shutil.copy2(exe,target)
    import winreg
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER,r"Software\Microsoft\Windows\CurrentVersion\Run",0,winreg.KEY_SET_VALUE) as k:
        winreg.SetValueEx(k,"AmaavigoBiometric",0,winreg.REG_SZ,'"'+str(target)+'" --run')
    subprocess.Popen([str(target),"--run"],creationflags=0x08000000)
def ui():
    import tkinter as tk
    from tkinter import ttk,messagebox
    import threading
    w=tk.Tk();w.title("Amaavigo • Biometric connector");w.geometry("550x370")
    panel=ttk.Frame(w,padding=24);panel.pack(fill="both",expand=True)
    ttk.Label(panel,text="Connect office attendance",font=("Segoe UI",19,"bold")).pack(anchor="w")
    ttk.Label(panel,text="Pair once. Device settings are managed in the HR portal.").pack(anchor="w",pady=(4,14))
    ttk.Label(panel,text="HTTPS portal URL").pack(anchor="w")
    url=ttk.Entry(panel);url.pack(fill="x")
    ttk.Label(panel,text="One-time pairing code").pack(anchor="w",pady=(10,0))
    code=ttk.Entry(panel,show="*");code.pack(fill="x")
    msg=tk.StringVar(value="Already paired. Start or repair automatic startup." if CFG.exists() else "Get the pairing code from your HR portal.")
    ttk.Label(panel,textvariable=msg,wraplength=490).pack(anchor="w",pady=10)
    ttk.Button(panel,text="Open local diagnostics folder",command=lambda:os.startfile(ROOT)).pack(anchor="w")
    def work():
        u,p=url.get(),code.get();btn.config(state="disabled")
        def task():
            try:
                if p.strip(): pair(u,p)
                elif not CFG.exists() or load().get("pending"): raise ValueError("Enter the pairing code")
                startup()
                w.after(0,lambda:msg.set("Connected. Agent starts now and whenever this Windows user signs in."))
            except Exception as e:
                text=str(e);w.after(0,lambda:msg.set(text))
            finally:w.after(0,lambda:btn.config(state="normal"))
        threading.Thread(target=task,daemon=True).start()
    btn=ttk.Button(panel,text="Pair & start automatic sync",command=work);btn.pack(anchor="w")
    w.mainloop()
if __name__=="__main__":
    if os.name!="nt": raise SystemExit("Windows pilot only")
    if "--run" in sys.argv: run()
    else: ui()
