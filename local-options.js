// Where this computer keeps what the app needs besides the database: Saga's
// e-Factura folder, caches and guide screenshots in data-private/. Shared by
// server.js and scripts/guide-screenshots.mjs, so both see the same app.

import { fileURLToPath } from 'node:url';
import { anafConvert } from './routes/invoices.js';
import { anafCache, fetchVatStatus } from './services/anaf.js';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));

export function localOptions() {
  return {
    invoices: {
      // Only for a database imported before the importer recorded where it found
      // Saga's e-Factura folder (see routes/invoices.js); new imports store it.
      legacyEfacturaDir: `${process.env.SAGA_DIR || 'C:\\SAGA C.3.0'}\\e-Factura`,
      cacheDir: local('./data-private/efactura-pdf'),
      convert: anafConvert,
    },
    // Supplier checks: answers are kept in data-private/ between runs.
    anaf: {
      cache: anafCache(local('./data-private/anaf-suppliers.json')),
      fetchStatus: fetchVatStatus,
    },
    guideShotsDir: local('./data-private/guide-shots'),
  };
}
