import assert from 'node:assert/strict';
import { toNameCase } from '../shared/nameCase';

const cases: [string, string][] = [
  ['sahil sagvekar', 'Sahil Sagvekar'], ['SAHIL SAGVEKAR', 'Sahil Sagvekar'], ['  sahil   SAGVEKAR ', 'Sahil Sagvekar'],
  ['Ronald McDonald', 'Ronald McDonald'], ['AK Sharma', 'AK Sharma'], ['Ravi Kumar III', 'Ravi Kumar III'],
  ["maria d'souza", "Maria D'Souza"], ['anne-marie o’brien', 'Anne-Marie O’Brien'], ['a.k. sharma', 'A.K. Sharma'],
  ['ravi (rk) iyer', 'Ravi (Rk) Iyer'], ['élodie', 'Élodie'], ['साहिल', 'साहिल'], ['New.Person@x.com', 'New.Person@x.com'], ['', ''],
];
for (const [input, expected] of cases) {
  assert.equal(toNameCase(input), expected, input);
  assert.equal(toNameCase(toNameCase(input)), toNameCase(input), `stable: ${input}`);
}
console.log('name case tests passed');
