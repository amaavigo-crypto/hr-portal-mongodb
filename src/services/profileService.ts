import { apiJson } from './apiClient';

/** The signed-in person's own profile photo. */
export const profileService = {
  myPhoto: () => apiJson<{ photo: string }>('/api/tenant/my-photo'),
  saveMyPhoto: (photo: string) => apiJson<{ photo: string }>('/api/tenant/my-photo', { photo }),
};
