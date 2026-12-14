import { createClient } from "npm:@supabase/supabase-js@2";

const keys = Deno.env.get("SUPABASE_SECRET_KEYS");
const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  keys ? JSON.parse(keys).default : Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const URUTAN = ["hook", "situasi", "situasi", "konflik", "konflik", "konflik",
  "puncak", "puncak", "twist", "twist", "penutup", "penutup"];
const TOKOH = ["Laras", "Dimas", "Kopi"];

function cek<T>(r: { data: T; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

async function gemini(cfg: Record<string, string>, prompt: string) {
  let galat = "";
  for (const model of [cfg.model, cfg.model_cadangan]) {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": Deno.env.get("GEMINI_API_KEY")!,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      },
    );
    if (r.ok) {
      const j = await r.json();
      const teks = j.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text ?? "").join("");
      try {
        return JSON.parse(teks);
      } catch {
        galat = `${model}: jawaban bukan JSON`;
      }
    } else galat = `${model}: ${r.status} ${await r.text()}`;
  }
  throw new Error("Gemini gagal. " + galat);
}

// deno-lint-ignore no-explicit-any
function periksa(klip: any[], cfg: Record<string, string>) {
  if (!Array.isArray(klip) || klip.length !== 12) return ["harus tepat 12 klip"];
  const masalah: string[] = [];
  klip.forEach((k, i) => {
    if (k.bagian !== URUTAN[i]) masalah.push(`klip ${i + 1} harus bagian ${URUTAN[i]}`);
    if (!k.narasi || !k.aksi || !k.latar) masalah.push(`klip ${i + 1} tidak lengkap`);
    if (!Array.isArray(k.tokoh) || k.tokoh.some((t: string) => !TOKOH.includes(t))) {
      masalah.push(`klip ${i + 1}: tokoh hanya boleh ${TOKOH.join(", ")}`);
    }
  });
  const kata = hitung(klip);
  if (kata < 105 || kata > 150) masalah.push(`narasi ${kata} kata, harus 120-140`);
  const semua = JSON.stringify(klip).toLowerCase();
  for (const w of cfg.kata_terlarang.split(",")) {
    if (new RegExp(`\\b${w.trim()}\\b`).test(semua)) masalah.push(`kata terlarang: ${w}`);
  }
  if (!klip.slice(10).some((k) => k.tokoh?.includes("Kopi"))) masalah.push("Kopi harus muncul di penutup");
  if (!String(klip[11].narasi).trim().endsWith("?")) masalah.push("klip 12 harus berakhir pertanyaan");
  return masalah;
}

// deno-lint-ignore no-explicit-any
const hitung = (klip: any[]) =>
  klip.map((k) => k.narasi ?? "").join(" ").split(/\s+/).filter(Boolean).length;

async function buatSkrip(cfg: Record<string, string>, ideId?: number) {
  let q = db.from("ide").select("*").eq("status", "baru");
  if (ideId) q = db.from("ide").select("*").eq("id", ideId);
  const ide = cek(await q.order("tanggal_tayang", { nullsFirst: false }).order("id").limit(1))?.[0];
  if (!ide) throw new Error("Ide tidak ditemukan");
  const saran = cek(await db.from("saran").select("isi").order("id", { ascending: false }).limit(1));

  const dasar = `Tulis skrip video vertikal 60 detik, narasi bahasa Indonesia santai, latar Indonesia.
Perasaan: ${ide.judul}. Wujud metafora (tampilkan secara harfiah): ${ide.wujud}.
Cerita orisinal. Jangan sebut merek, studio, atau karakter film.
Tokoh yang boleh: Laras, Dimas, Kopi (kucing). Adegan tanpa tokoh boleh (tokoh: []).
Tepat 12 klip, urutan bagian: ${URUTAN.join(", ")}.
Total narasi 120-140 kata, kalimat pendek. Hook dimulai dari gambar atau pertanyaan.
Penutup berisi pesan, Kopi muncul, klip 12 diakhiri pertanyaan ringan.
${saran?.[0] ? "Masukan dari evaluasi: " + saran[0].isi : ""}
Balas JSON: {"klip":[{"bagian":"","narasi":"","tokoh":[],"aksi":"","latar":"","kamera":"","suasana":""}]}
aksi, latar, kamera, suasana ditulis dalam bahasa Inggris. Jangan jelaskan wajah atau pakaian tokoh.`;

  let prompt = dasar;
  // deno-lint-ignore no-explicit-any
  let klip: any[] = [];
  let masalah: string[] = [];
  for (let coba = 0; coba < 3; coba++) {
    klip = (await gemini(cfg, prompt)).klip ?? [];
    masalah = periksa(klip, cfg);
    if (!masalah.length) break;
    prompt = `${dasar}\n\nPerbaiki hasil ini:\n${JSON.stringify({ klip })}\nMasalah: ${masalah.join("; ")}`;
  }
  if (klip.length !== 12) throw new Error("Skrip gagal: " + masalah.join("; "));

  // Prompt dirakit oleh kode supaya deskripsi tokoh selalu identik
  const baris = klip.map((k, i) => ({
    nomor: i + 1,
    bagian: String(k.bagian),
    narasi: String(k.narasi),
    prompt_gambar: [
      cfg.gaya,
      ...(Array.isArray(k.tokoh) ? k.tokoh : []).map((t: string) => cfg[`tokoh_${t}`]),
      k.aksi, k.latar, k.kamera, k.suasana, cfg.larangan,
    ].filter(Boolean).join(", "),
    prompt_gerak: cfg.gerak,
  }));

  cek(await db.from("skrip").delete().eq("ide_id", ide.id));
  const s = cek(await db.from("skrip").insert({
    ide_id: ide.id,
    jumlah_kata: hitung(klip),
    catatan: masalah.join("; ") || null,
  }).select().single());
  cek(await db.from("klip").insert(baris.map((b) => ({ ...b, skrip_id: s.id }))));
  cek(await db.from("ide").update({ status: "skrip" }).eq("id", ide.id));
  return { ide: ide.judul, skrip_id: s.id, catatan: masalah, klip: baris };
}

async function risetIde(cfg: Record<string, string>) {
  const lama = cek(await db.from("ide").select("judul")) ?? [];
  const hasil = await gemini(cfg, `Usulkan 10 ide video baru tentang hubungan dan emosi sehari-hari,
masing-masing satu perasaan dengan satu wujud benda atau tempat. Jangan ulangi: ${lama.map((i) => i.judul).join("; ")}.
Balas JSON: {"ide":[{"judul":"","wujud":""}]}`);
  return cek(await db.from("ide").upsert(
    hasil.ide.map((i: { judul: string; wujud: string }) => ({ judul: i.judul, wujud: i.wujud })),
    { onConflict: "judul", ignoreDuplicates: true },
  ).select());
}

async function kalender() {
  const akhir = cek(await db.from("ide").select("tanggal_tayang")
    .not("tanggal_tayang", "is", null).order("tanggal_tayang", { ascending: false }).limit(1));
  const kosong = cek(await db.from("ide").select("id, judul").is("tanggal_tayang", null)
    .order("id").limit(10)) ?? [];
  const tgl = new Date(akhir?.[0]?.tanggal_tayang ?? Date.now());
  const jadwal = [];
  for (const i of kosong) {
    tgl.setUTCDate(tgl.getUTCDate() + 3);
    const tanggal_tayang = tgl.toISOString().slice(0, 10);
    cek(await db.from("ide").update({ tanggal_tayang }).eq("id", i.id));
    jadwal.push({ ...i, tanggal_tayang });
  }
  return jadwal;
}

async function evaluasi(cfg: Record<string, string>, b: Record<string, number>) {
  cek(await db.from("evaluasi").insert({
    ide_id: b.ide_id, tayangan: b.tayangan, rata_detik: b.rata_detik,
    persen_3_detik: b.persen_3_detik, komentar: b.komentar, pengikut_baru: b.pengikut_baru,
  }));
  const data = cek(await db.from("evaluasi").select("*, ide(judul, wujud)")
    .order("id", { ascending: false }).limit(20));
  const hasil = await gemini(cfg, `Ini statistik video pendek (terbaru dulu): ${JSON.stringify(data)}
Beri maksimal 3 saran konkret untuk skrip berikutnya. Jangan menyimpulkan berlebihan jika data sedikit.
Balas JSON: {"saran":"teks"}`);
  cek(await db.from("saran").insert({ isi: String(hasil.saran) }));
  return hasil;
}

// ---------- Buat Video: naskah -> 12 gambar (Cloudflare) -> GitHub ----------
const REPO = "Mhmmdryhaan/perakit";

async function gh(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${Deno.env.get("GITHUB_TOKEN")}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "cozawrld-agent",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`GitHub ${path}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : await r.json();
}

async function gambar(prompt: string): Promise<string> {
  const form = new FormData();
  form.append("prompt", prompt);
  form.append("width", "768");
  form.append("height", "1344");
  const r = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${Deno.env.get("CF_ACCOUNT_ID")}/ai/run/@cf/black-forest-labs/flux-2-klein-4b`,
    { method: "POST", headers: { Authorization: `Bearer ${Deno.env.get("CF_API_TOKEN")}` }, body: form },
  );
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.result?.image) throw new Error(`Cloudflare: ${r.status} ${JSON.stringify(j?.errors ?? j)}`);
  return j.result.image; // JPEG dalam base64
}

async function buatVideo(cfg: Record<string, string>, naskah?: string) {
  await gh("contents/.github/workflows/video.yml"); // pastikan perakit sudah terpasang
  await gh("contents/video.jsx");
  let cerita = String(naskah ?? "").trim();
  if (!cerita) {
    const s = cek(await db.from("skrip").select("id").order("id", { ascending: false }).limit(1));
    if (!s?.[0]) throw new Error("Isi naskah dulu");
    const k = cek(await db.from("klip").select("narasi").eq("skrip_id", s[0].id).order("nomor"));
    cerita = (k ?? []).map((x) => x.narasi).join(" ");
  }
  const hasil = await gemini(cfg, `Ubah naskah ini menjadi tepat 12 adegan video vertikal TANPA SUARA.
Penonton harus paham hanya dari gambar dan teks pendek.
"prompt": bahasa Inggris, metafora visual yang jelas, latar Indonesia, benda, tangan, siluet, atau tampak belakang.
Jangan tampilkan wajah dari dekat. Jangan minta tulisan di dalam gambar. Jangan sebut merek atau studio.
Ulangi deskripsi tempat dan benda utama di setiap prompt agar konsisten.
"teks": bahasa Indonesia santai, maksimal 7 kata. Teks terakhir berupa pertanyaan.
Balas JSON: {"adegan":[{"prompt":"","teks":""}]}
Naskah: ${cerita}`);
  const adegan = hasil.adegan;
  if (!Array.isArray(adegan) || adegan.length !== 12) throw new Error("Gemini tidak memberi 12 adegan, coba lagi");

  const foto: string[] = [];
  for (let i = 0; i < 12; i += 6) {
    foto.push(...await Promise.all(adegan.slice(i, i + 6).map((a) =>
      gambar(`${a.prompt}, ${cfg.gaya}, no text, no letters, no watermark, no logo`)
    )));
  }

  const ref = await gh("git/ref/heads/main");
  const induk = await gh(`git/commits/${ref.object.sha}`);
  const lama = await gh(`git/trees/${induk.tree.sha}`);
  const blob = async (path: string, content: string, encoding: string) => ({
    path, mode: "100644", type: "blob",
    sha: (await gh("git/blobs", "POST", { content, encoding })).sha,
  });
  const baru: unknown[] = [];
  for (let i = 0; i < 12; i++) baru.push(await blob(`${String(i + 1).padStart(2, "0")}.jpg`, foto[i], "base64"));
  baru.push(await blob("teks.txt", adegan.map((a) => String(a.teks).replace(/\s+/g, " ")).join("\n"), "utf-8"));
  const namaBaru = new Set((baru as { path: string }[]).map((b) => b.path));
  for (const f of lama.tree) { // buang gambar/klip video sebelumnya
    if (/^\d\d\./.test(f.path) && !namaBaru.has(f.path)) baru.push({ path: f.path, mode: "100644", type: "blob", sha: null });
  }
  const tree = await gh("git/trees", "POST", { base_tree: induk.tree.sha, tree: baru });
  const commit = await gh("git/commits", "POST", { message: "Bahan video baru", tree: tree.sha, parents: [ref.object.sha] });
  await gh("git/refs/heads/main", "PATCH", { sha: commit.sha });
  await gh("actions/workflows/video.yml/dispatches", "POST", { ref: "main" });
  return { teks: adegan.map((a) => a.teks), halaman: `https://github.com/${REPO}/actions` };
}

async function cekVideo() {
  const run = (await gh("actions/workflows/video.yml/runs?per_page=1")).workflow_runs[0];
  if (!run) return { status: "belum ada" };
  return { status: run.status, hasil: run.conclusion, halaman: run.html_url };
}

async function layani(req: Request) {
  const rahasia = Deno.env.get("AGENT_KEY");
  if (!rahasia || req.headers.get("x-agent-key") !== rahasia) {
    return Response.json({ error: "Kunci salah" }, { status: 401 });
  }
  try {
    const b = await req.json();
    const cfg = Object.fromEntries(
      (cek(await db.from("config").select("*")) ?? []).map((r) => [r.kunci, r.nilai]),
    );
    const tugas: Record<string, () => Promise<unknown>> = {
      skrip: () => buatSkrip(cfg, b.ide_id),
      ide: () => risetIde(cfg),
      kalender,
      video: () => buatVideo(cfg, b.naskah),
      cek: cekVideo,
      evaluasi: () => evaluasi(cfg, b),
    };
    if (!tugas[b.tugas]) throw new Error("tugas harus: skrip, ide, kalender, evaluasi, video, atau cek");
    return Response.json({ ok: true, hasil: await tugas[b.tugas]() });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}

// Izinkan halaman kantor di browser memanggil agent
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-agent-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const res = await layani(req);
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
  return res;
});
