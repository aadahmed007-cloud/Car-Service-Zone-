import type { PaginationMeta, WorkshopSettings } from '../../types';

export const DEFAULT_PAGINATION: PaginationMeta = {
  page: 1,
  limit: 50,
  total: 0,
  totalPages: 1,
};

export const DEFAULT_SETTINGS: WorkshopSettings = {
  name: 'Car Service Zone',
  tagline: 'مركز صيانة سيارات معتمد',
  phone: '',
  email: '',
  address: '',
  vatNumber: '',
  vatPercentage: 14,
  currency: 'ج.م',
  invoicePrefix: 'INV-2026-',
  workOrderPrefix: 'JC-2026-',
  footerNote: 'شكراً لتعاملكم معنا',
  logoUrl: '',
};
