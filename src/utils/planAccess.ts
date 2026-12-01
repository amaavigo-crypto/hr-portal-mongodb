/** Which screens a company's plan includes. This only hides things: the server refuses blocked modules itself. */
import type { FeatureKey } from '../../shared/billing';

const MODULE_FEATURE: Record<string, FeatureKey> = {
  'document-version-control': 'documents', policies: 'documents',
  'leave-management': 'leave', payroll: 'payroll', people: 'people', performance: 'performance', hrbp: 'hrbp',
  tasks: 'tasks', wellbeing: 'wellbeing', 'talent-hiring': 'hiring', 'my-hiring': 'hiring', 'hiring-automation': 'hiring',
};

export const moduleFeature = (module: string): FeatureKey | undefined =>
  MODULE_FEATURE[module] || (module.startsWith('talent-acquisition') ? 'hiring' : undefined);

type Features = string[] | null | undefined;
export const hasPlanFeature = (features: Features, feature: FeatureKey) => !features || features.includes(feature);
export function planAllows(features: Features, module: string): boolean {
  const feature = moduleFeature(module);
  return !feature || hasPlanFeature(features, feature);
}
