import { describe, expect, it } from 'vitest';
import { nameParts } from './name-parts';

describe('nameParts', () => {
  it.each([
    ['status', ['status', '']],
    ['pelanggan_alamat_id', ['pelanggan_alamat_', 'id']],
    ['riwayat-status-pesanan', ['riwayat-status-', 'pesanan']],
    ['laporan penjualan bulanan', ['laporan penjualan ', 'bulanan']],
    // The last word is too long to keep as a whole, there is no second word, or hardly anything stands before it.
    ['tanggal_pertanggungjawaban', ['tanggal_pertanggun', 'gjawaban']],
    ['nomorpesananpelanggan', ['nomorpesananp', 'elanggan']],
    ['id_pelangganutama', ['id_pelang', 'ganutama']],
  ])('%s', (name, parts) => expect(nameParts(name)).toEqual(parts));
});
