// Yalnızca tip denetimi içindir (çalışma anında yüklenmez). JavaScript kodundaki
// JSDoc açıklamaları bu tanımlarla `npm run typecheck` ile denetlenir.

import 'express';

declare global {
  namespace Express {
    interface Request {
      /** Kimlik: kullanıcı oturumu ya da API anahtarı (requirePerm doldurur). */
      who?: { kind: 'user'; session: any; token: string } | { kind: 'api'; name: string };
      /** Loglarda görünen ad: kullanıcı adı ya da 'api:<anahtar adı>'. */
      actor?: string;
    }
  }
}

export {};
