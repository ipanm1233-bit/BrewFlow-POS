export type OrdersListViewState = 'skeleton' | 'empty' | 'filtered-empty' | 'list';

export interface OrdersListViewStateInput {
  /** True selama hydration data dari Supabase belum selesai. */
  isHydrating: boolean;
  /** Total pesanan yang sudah ada di store (sebelum filter). */
  totalOrders: number;
  /** Jumlah pesanan yang lolos filter dan siap ditampilkan di halaman aktif. */
  visibleCount: number;
}

/**
 * Menentukan tampilan daftar pesanan:
 * - Skeleton hanya saat data awal masih dimuat dan belum ada baris yang bisa ditampilkan.
 * - Empty state baru boleh muncul setelah loading selesai dan datanya benar-benar kosong.
 */
export function resolveOrdersListViewState({
  isHydrating,
  totalOrders,
  visibleCount,
}: OrdersListViewStateInput): OrdersListViewState {
  if (visibleCount > 0) return 'list';
  if (isHydrating) return 'skeleton';
  if (totalOrders === 0) return 'empty';
  return 'filtered-empty';
}
