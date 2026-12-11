import { Boxes, Tags, Laptop } from 'lucide-react';
import { createModuleNav, type NavItem } from '../moduleNav';

/**
 * Simplified inventory: one Assets page (register, assignments, requests and charges), Categories, and My assets.
 * The older sections (overview, procurement, stock, audits, reports…) are hidden; their data and server actions remain.
 */
export const inventorySections = [
  ['assets', 'Assets', Boxes],
  ['settings', 'Categories', Tags],
  ['mine', 'My assets', Laptop],
] as const;

export const inventoryNav = createModuleNav(
  'amaavigo_inventory_tab',
  inventorySections.map((s) => s[0]),
  'assets',
  Object.fromEntries(inventorySections.map((s) => [s[0], s[2]])),
);

export function inventoryNavItems(wide: boolean): NavItem[] {
  return inventorySections.filter((s) => wide || s[0] === 'mine').map(([key, label]) => ({ key, label }));
}
