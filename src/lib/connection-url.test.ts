import { describe, expect, it } from 'vitest';
import { isHost, readConnectionUrl } from './connection-url';

const read = (text: string) => {
  const url = readConnectionUrl(text);
  return url && [url.type, url.host, url.port, url.user, url.password, url.database, url.sslMode];
};

describe('a pasted connection URL', () => {
  it('is taken apart', () => {
    expect(read('postgres://ani:s3cret@db.example.com:6543/shop?sslmode=require')).toEqual(['postgresql', 'db.example.com', '6543', 'ani', 's3cret', 'shop', 'require']);
    expect(read('mysql://root@localhost/shop')).toEqual(['mysql', 'localhost', '', 'root', '', 'shop', null]);
    expect(read('mariadb://db.example.com')).toEqual(['mysql', 'db.example.com', '', '', '', '', null]);
  });

  it('can be the line of a .env file or the form of another language', () => {
    expect(read('DATABASE_URL="postgresql://ani:x@db/shop?schema=public"')).toEqual(['postgresql', 'db', '', 'ani', 'x', 'shop', null]);
    expect(read('export DB_URL=mysql+pymysql://ani:x@db/shop')).toEqual(['mysql', 'db', '', 'ani', 'x', 'shop', null]);
    expect(read('jdbc:postgresql://db:5433/shop?user=ani&password=x&ssl=true')).toEqual(['postgresql', 'db', '5433', 'ani', 'x', 'shop', 'require']);
  });

  it('keeps a password whole, encoded or not', () => {
    expect(read('postgres://ani:p%40ss%2Fword@db/shop')![4]).toBe('p@ss/word');
    expect(read('postgres://ani:p@ss/w?rd@db:5432/shop')!.slice(1, 6)).toEqual(['db', '5432', 'ani', 'p@ss/w?rd', 'shop']);
    expect(read('postgres://ani:100%@db/shop')![4]).toBe('100%');
    expect(read('postgres://ani:x@db/shop?application_name=me@work')!.slice(1, 6)).toEqual(['db', '', 'ani', 'x', 'shop']);
  });

  it('can have an IPv6 host and every TLS mode', () => {
    expect(read('postgres://ani@[::1]:5433/shop')!.slice(1, 3)).toEqual(['::1', '5433']);
    expect(read('postgres://db/shop?sslmode=verify-full')![6]).toBe('verify-full');
    expect(read('mysql://db/shop?ssl-mode=VERIFY_CA')![6]).toBe('verify-ca');
    expect(read('postgres://db/shop?sslmode=disable')![6]).toBe('disable');
  });

  it('is not every text', () => {
    expect(readConnectionUrl('localhost')).toBeNull();
    expect(readConnectionUrl('mongodb://db/shop')).toBeNull();
    expect(readConnectionUrl('postgres')).toBeNull();
  });
});

describe('a host', () => {
  it('has no scheme and no account, which could hold a password', () => {
    expect(['localhost', 'db.example.com', '10.0.0.4', '::1', '/var/run/postgresql'].every(isHost)).toBe(true);
    expect(['mongodb://ani:x@db', 'ani:x@db'].some(isHost)).toBe(false);
  });
});
