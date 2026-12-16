// Supplier checks with ANAF's public VAT registry (no login, no key):
// is the supplier a VAT payer, on cash-basis VAT, inactive or deregistered?
// Only suppliers' tax IDs (public company data) are sent; nothing else.
//
// Results are cached in data-private/ so a page view never waits for ANAF:
// the check runs when the accountant presses the button.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export const ANAF_URL = 'https://webservicesp.anaf.ro/api/PlatitorTvaRest/v9/tva';
// ANAF's rules for this service: at most 100 tax IDs per request, 1 request per second.
const BATCH = 100;
const PAUSE_MS = 1100;

// "RO 1234567" -> 1234567. Foreign or malformed codes return null: ANAF only knows Romanian ones.
export function romanianCui(value) {
  const digits = String(value ?? '').replace(/^\s*RO/i, '').trim();
  return /^\d{2,10}$/.test(digits) ? Number(digits) : null;
}

const day = (s) => (s ? s : null); // ANAF sends "" for "no date"

/** The few facts we use from ANAF's long answer. */
export function summarize(found) {
  const g = found.date_generale ?? {};
  const vat = found.inregistrare_scop_Tva ?? {};
  const cash = found.inregistrare_RTVAI ?? {};
  const inactive = found.stare_inactiv ?? {};
  return {
    cui: g.cui,
    name: g.denumire ?? null,
    vatPayer: Boolean(vat.scpTVA),
    // Periods matter more than today's flag: a supplier that merged in 2025
    // was a VAT payer for the 2024 invoices.
    vatPeriods: (vat.perioade_TVA ?? []).filter((p) => p.data_inceput_ScpTVA)
      .map((p) => ({ from: p.data_inceput_ScpTVA, to: day(p.data_sfarsit_ScpTVA) })),
    registration: g.stare_inregistrare ?? null, // "INREGISTRAT din data …", "DIZOLVARE … din data …"
    cashVat: Boolean(cash.statusTvaIncasare),
    cashVatFrom: day(cash.dataInceputTvaInc),
    inactive: Boolean(inactive.statusInactivi),
    inactiveFrom: day(inactive.dataInactivare),
    deregisteredOn: day(inactive.dataRadiere),
    eFactura: Boolean(g.statusRO_e_Factura),
  };
}

const ro = (iso) => iso.split('-').reverse().join('.');

// Registry states that mean the firm is closing or closed. Others ("Transfer
// (sosire)", "Reluare activitate", "Modificare publici") are ordinary changes
// of a working firm, e.g. a move to another tax office.
const CLOSED = /^(RADIERE|DIZOLVARE|LICHIDARE|FALIMENT|INSOLVEN|SUSPENDARE|INCETARE|INTRERUPERE)/i;

function vatPayerOn(s, date) {
  if (!s.vatPeriods?.length) return s.vatPayer;
  return s.vatPeriods.some((p) => p.from <= date && (!p.to || date <= p.to));
}

/** What the accountant should know about one supplier, as level + words.
 *  activity: the supplier's last document date and the VAT on its invoices.
 *  A status only becomes a problem when there are invoices after it changed:
 *  an inactive supplier last used in 2022 is history, not a VAT risk. */
export function assessSupplier(s, { lastDate = null, vat = 0 } = {}) {
  if (!s) return { level: 'unknown', label: 'Neverificat', detail: null };
  if (s.notFound) return { level: 'unknown', label: 'Negăsit la ANAF', detail: 'CUI-ul nu apare în registrul ANAF. Verifică dacă e corect în Saga.' };
  const after = (date) => Boolean(date && lastDate && lastDate >= date);
  if (s.deregisteredOn) {
    return after(s.deregisteredOn)
      ? { level: 'bad', label: 'Radiat', detail: `Radiat la ${ro(s.deregisteredOn)}, dar are facturi după această dată.` }
      : { level: 'unknown', label: 'Radiat', detail: `Radiat la ${ro(s.deregisteredOn)}. Ultimele facturi sunt dinainte.` };
  }
  if (s.inactive) {
    // Since 2017 VAT on invoices from an inactive supplier is not deductible
    // (Codul fiscal art. 11 alin. 1^5).
    return after(s.inactiveFrom)
      ? { level: 'bad', label: 'Inactiv', detail: `Inactiv din ${ro(s.inactiveFrom)} și are facturi după această dată: TVA-ul lor nu e deductibil.` }
      : { level: 'warning', label: 'Inactiv', detail: `Inactiv${s.inactiveFrom ? ` din ${ro(s.inactiveFrom)}` : ''}. Facturile de până acum sunt dinainte; TVA-ul de pe facturi noi nu s-ar putea deduce.` };
  }
  if (vat > 0 && !(lastDate ? vatPayerOn(s, lastDate) : s.vatPayer)) {
    return { level: 'warning', label: 'Neplătitor de TVA', detail: `Nu era plătitor de TVA${lastDate ? ` la data ultimei facturi (${ro(lastDate)})` : ""}, dar pe facturile lui apare TVA.` };
  }
  if (s.registration && CLOSED.test(s.registration)) {
    return { level: 'unknown', label: 'Nu mai funcționează', detail: s.registration.charAt(0) + s.registration.slice(1).toLowerCase() };
  }
  if (s.cashVat) {
    return { level: 'info', label: 'TVA la încasare', detail: `Aplică TVA la încasare${s.cashVatFrom ? ` din ${ro(s.cashVatFrom)}` : ''}: TVA-ul se deduce doar după plata facturii.` };
  }
  return { level: 'good', label: s.vatPayer ? 'Activ, plătitor TVA' : 'Activ', detail: null };
}

/** Asks ANAF about every tax ID, in batches. Returns Map(cui -> summary | { notFound }). */
export async function fetchVatStatus(cuis, date, { fetchFn = fetch, pauseMs = PAUSE_MS } = {}) {
  const result = new Map();
  const list = [...new Set(cuis)];
  for (let i = 0; i < list.length; i += BATCH) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
    const res = await fetchFn(ANAF_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(list.slice(i, i + BATCH).map((cui) => ({ cui, data: date }))),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`ANAF a răspuns cu HTTP ${res.status}`);
    const body = await res.json();
    for (const found of body.found ?? []) result.set(found.date_generale.cui, summarize(found));
    for (const cui of body.notFound ?? []) result.set(Number(cui), { cui: Number(cui), notFound: true });
  }
  return result;
}

/** A JSON file of { cui: { checkedOn, ...summary } }, kept in data-private/. */
export function anafCache(file) {
  let memory = null;
  return {
    // Goes up after every check, so whoever keeps results built on these
    // statuses (the firm summaries) knows to rebuild them.
    version: 0,
    async read() {
      if (memory) return memory;
      try { memory = JSON.parse(await readFile(file, 'utf8')); } catch { memory = {}; }
      return memory;
    },
    async merge(statuses, checkedOn) {
      const all = await this.read();
      for (const [cui, status] of statuses) all[cui] = { ...status, checkedOn };
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, JSON.stringify(all, null, 1));
      this.version += 1;
      return all;
    },
  };
}
