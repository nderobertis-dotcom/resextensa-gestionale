import { createClient } from 'jsr:@supabase/supabase-js@2';

// Raccolta dati anagrafici: endpoint pubblico (verify_jwt = false) protetto da token personale
// (256 bit, salvato solo come hash SHA-256). Un solo invio per link, file verificati dai magic bytes.
const ORIGINI = ['https://nderobertis-dotcom.github.io'];
const MAX_FILE = 10 * 1024 * 1024;
const MAX_FILES = 6;
const CONSERVA_MESI = 24;

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

function cors(req: Request) {
  const o = req.headers.get('origin') || '';
  return {
    'Access-Control-Allow-Origin': ORIGINI.includes(o) ? o : ORIGINI[0],
    'Access-Control-Allow-Headers': 'content-type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Vary': 'Origin',
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function sha256(s: string) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

async function trovaLink(token: string) {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token || '')) return null;
  const { data } = await sb.from('raccolta_dati').select('*').eq('token_hash', await sha256(token)).maybeSingle();
  return data;
}

function tipoFile(b: Uint8Array): { ext: string; mime: string } | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: 'png', mime: 'image/png' };
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { ext: 'pdf', mime: 'application/pdf' };
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: 'webp', mime: 'image/webp' };
  return null;
}

const CAMPI: Record<string, { max: number; req?: boolean; re?: RegExp }> = {
  cognome: { max: 80, req: true }, nome: { max: 80, req: true }, sesso: { max: 1, re: /^[MF]?$/ },
  data_nascita: { max: 10, req: true, re: /^\d{4}-\d{2}-\d{2}$/ }, luogo_nascita: { max: 100, req: true },
  citta_residenza: { max: 100, req: true }, indirizzo: { max: 150, req: true },
  codice_fiscale: { max: 16, req: true, re: /^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/ },
  telefono: { max: 30, req: true, re: /^[+\d][\d\s./-]{5,29}$/ }, email: { max: 120, req: true, re: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  pec: { max: 120, re: /^([^\s@]+@[^\s@]+\.[^\s@]+)?$/ },
  doc_tipo: { max: 30, req: true, re: /^(CARTA D'IDENTITÀ|PATENTE|PASSAPORTO)$/ }, doc_num: { max: 40, req: true },
  doc_scadenza: { max: 10, re: /^(\d{4}-\d{2}-\d{2})?$/ }, doc_rilasciato_da: { max: 100 },
  carta_freccia: { max: 40 }, iban: { max: 34, re: /^([A-Z]{2}\d{2}[A-Z0-9]{11,30})?$/ }, istituto_bancario: { max: 100 }, intestatario_conto: { max: 100 },
};

// Avviso email (opzionale): serve il secret RESEND_API_KEY. Non contiene dati personali, solo il nome.
// Con l'account Resend gratuito e senza dominio verificato si puo' scrivere solo all'indirizzo con cui ci si e' registrati.
async function avvisa(nominativo: string) {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return;
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        from: 'ResExtensa Gestionale <onboarding@resend.dev>',
        to: [Deno.env.get('NOTIFICA_EMAIL') || 'nderobertis@gmail.com'],
        subject: `Modulo dati ricevuto: ${nominativo}`,
        html: `<p><b>${esc(nominativo)}</b> ha compilato il modulo dati.</p><p>Apri il gestionale, Rubrica &rarr; <b>Raccolta dati</b> per rivedere e applicare i dati.</p>`,
      }),
    });
  } catch (_e) { /* l'avviso non deve mai far fallire l'invio */ }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  const url = new URL(req.url);
  try {
    if (req.method === 'GET') {
      const l = await trovaLink(url.searchParams.get('t') || '');
      if (!l || l.stato === 'ANNULLATO') return json(req, { errore: 'Link non valido' }, 404);
      if (l.stato !== 'INVIATO') return json(req, { errore: 'Modulo già compilato. Grazie!' }, 410);
      if (new Date(l.scade_il) < new Date()) return json(req, { errore: 'Link scaduto: chiedi un nuovo link a ResExtensa' }, 410);
      // Precompila solo dati non sensibili
      const { data: r } = l.rubrica_id ? await sb.from('rubrica').select('cognome,nome,email').eq('id', l.rubrica_id).maybeSingle() : { data: null };
      return json(req, { nominativo: l.nominativo, precompila: r || {}, scade_il: l.scade_il });
    }

    if (req.method === 'POST') {
      const fd = await req.formData();
      const token = String(fd.get('t') || '');
      const l = await trovaLink(token);
      if (!l || l.stato !== 'INVIATO' || new Date(l.scade_il) < new Date()) return json(req, { errore: 'Link non valido o già usato' }, 410);

      let dati: Record<string, string> = {};
      try { dati = JSON.parse(String(fd.get('dati') || '{}')); } catch { return json(req, { errore: 'Dati non validi' }, 400); }
      const puliti: Record<string, string> = {};
      for (const [k, regola] of Object.entries(CAMPI)) {
        let v = String(dati[k] ?? '').trim();
        if (k === 'codice_fiscale' || k === 'iban') v = v.replace(/\s/g, '').toUpperCase();
        if (v.length > regola.max) return json(req, { errore: `Campo troppo lungo: ${k}` }, 400);
        if (regola.req && !v) return json(req, { errore: `Campo obbligatorio mancante: ${k}` }, 400);
        if (v && regola.re && !regola.re.test(v)) return json(req, { errore: `Formato non valido: ${k}` }, 400);
        puliti[k] = v;
      }
      if (String(fd.get('consenso')) !== 'true') return json(req, { errore: 'Serve il consenso al trattamento dei dati' }, 400);

      const firma = fd.get('firma');
      if (!(firma instanceof File) || firma.size < 200 || firma.size > 500_000) return json(req, { errore: 'Firma mancante' }, 400);
      const files = fd.getAll('allegati').filter((f): f is File => f instanceof File);
      const tipi = fd.getAll('tipi').map(String);
      if (!files.length || files.length > MAX_FILES || tipi.length !== files.length) return json(req, { errore: 'Allega il documento (fronte/retro)' }, 400);
      if (!tipi.some((t) => t.startsWith('documento'))) return json(req, { errore: 'Allega il documento di identità' }, 400);

      const caricati: { path: string; kind: string; mime: string; size: number; nome: string }[] = [];
      const daCaricare: { path: string; bytes: Uint8Array; mime: string; kind: string; nome: string }[] = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        if (f.size === 0 || f.size > MAX_FILE) return json(req, { errore: `File troppo grande o vuoto: ${f.name}` }, 400);
        const bytes = new Uint8Array(await f.arrayBuffer());
        const t = tipoFile(bytes);
        if (!t) return json(req, { errore: `Formato non ammesso (usa JPG, PNG o PDF): ${f.name}` }, 400);
        const kind = /^(documento_fronte|documento_retro|documento|cv)$/.test(tipi[i]) ? tipi[i] : 'altro';
        daCaricare.push({ path: `${l.id}/${kind}_${i + 1}.${t.ext}`, bytes, mime: t.mime, kind, nome: f.name.slice(0, 120) });
      }
      const fb = new Uint8Array(await firma.arrayBuffer());
      if (tipoFile(fb)?.ext !== 'png') return json(req, { errore: 'Firma non valida' }, 400);

      // Blocca il link PRIMA di caricare (atomico: un solo invio possibile)
      const conserva = new Date(); conserva.setMonth(conserva.getMonth() + CONSERVA_MESI);
      const { data: blocco } = await sb.from('raccolta_dati').update({ stato: 'RICEVUTO', ricevuto_il: new Date().toISOString(), consenso_privacy: true, conserva_fino_al: conserva.toISOString().slice(0, 10) })
        .eq('id', l.id).eq('stato', 'INVIATO').select('id');
      if (!blocco?.length) return json(req, { errore: 'Link già usato' }, 410);

      const ripristina = async () => { await sb.from('raccolta_dati').update({ stato: 'INVIATO', ricevuto_il: null }).eq('id', l.id); };
      for (const f of daCaricare) {
        const { error } = await sb.storage.from('raccolta-dati').upload(f.path, f.bytes, { contentType: f.mime, upsert: true });
        if (error) { await ripristina(); return json(req, { errore: 'Errore nel salvataggio dei file, riprova' }, 500); }
        caricati.push({ path: f.path, kind: f.kind, mime: f.mime, size: f.bytes.length, nome: f.nome });
      }
      const firmaPath = `${l.id}/firma.png`;
      const { error: e2 } = await sb.storage.from('raccolta-dati').upload(firmaPath, fb, { contentType: 'image/png', upsert: true });
      if (e2) { await ripristina(); return json(req, { errore: 'Errore nel salvataggio della firma, riprova' }, 500); }

      const { error: e3 } = await sb.from('raccolta_dati').update({ dati: puliti, allegati: caricati, firma_path: firmaPath }).eq('id', l.id);
      if (e3) { await ripristina(); return json(req, { errore: 'Errore nel salvataggio, riprova' }, 500); }
      await avvisa(l.nominativo);
      return json(req, { ok: true });
    }
    return json(req, { errore: 'Metodo non supportato' }, 405);
  } catch (_e) {
    return json(req, { errore: 'Errore del server' }, 500);
  }
});
