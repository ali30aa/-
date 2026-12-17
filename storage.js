'use strict';
/**
 * طبقة حفظ «وصلني».
 *
 * - مع DATABASE_URL: PostgreSQL خارجية دائمة (Neon المجانية مثلاً).
 *   كل حالة التطبيق مستند JSON واحد في جدول wassalni_state (صف واحد
 *   بمفتاح 'main' مع رقم إصدار يزيد عند كل كتابة)، والصور المرفوعة
 *   في جدول wassalni_uploads كـ Base64. الكتابة متسلسلة عبر سلسلة
 *   وعود حتى لا تتداخل، وكل كتابة لقطة كاملة تُلتقط لحظة الحفظ.
 *   هذا يكفي حجم الإطلاق الأول بنسخة خادم واحدة (Render free نسخة
 *   واحدة)؛ تشغيل أكثر من نسخة خادم على نفس القاعدة غير مدعوم لأن
 *   كل نسخة تحمل الحالة في ذاكرتها وآخر كاتب يفوز بالمستند كله.
 * - بدون DATABASE_URL: ملف JSON محلي (data/db.json أو DB_PATH)
 *   وصور في مجلد بجانبه — للتطوير والاختبار فقط، لأن قرص Render
 *   المجاني مؤقت ويُمسح مع كل نشر/إعادة تشغيل.
 */
const fs = require('fs');
const path = require('path');

const STATE_ID = 'main';

function pgPoolFromUrl(databaseUrl) {
  const { Pool } = require('pg');
  const needsSsl = /sslmode=(require|verify-ca|verify-full)/i.test(databaseUrl)
    || /\.neon\.tech/i.test(databaseUrl)
    || process.env.PGSSLMODE === 'require';
  return new Pool({
    connectionString: databaseUrl,
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
    ...(needsSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
}

class PgStorage {
  constructor(pool) {
    this.mode = 'postgres';
    this.persistent = true;
    this.pool = pool;
    this.writeChain = Promise.resolve();
    this.lastError = null;
  }

  async init() {
    const existing = await this.pool.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('wassalni_state', 'wassalni_uploads')`,
    );
    const have = new Set(existing.rows.map((r) => r.table_name));
    if (!have.has('wassalni_state')) {
      await this.pool.query(`CREATE TABLE wassalni_state (
        id TEXT PRIMARY KEY,
        doc JSONB NOT NULL,
        version BIGINT NOT NULL DEFAULT 1,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    }
    if (!have.has('wassalni_uploads')) {
      // الصورة Base64 نصاً: محمول بين محركات/مشغلات Postgres بلا مفاجآت bytea
      await this.pool.query(`CREATE TABLE wassalni_uploads (
        name TEXT PRIMARY KEY,
        mime TEXT NOT NULL,
        data_base64 TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    }
  }

  /** يعيد المستند المحفوظ أو null إن كانت القاعدة جديدة. */
  async load() {
    const r = await this.pool.query('SELECT doc, version FROM wassalni_state WHERE id = $1', [STATE_ID]);
    if (!r.rows.length) return null;
    const doc = r.rows[0].doc;
    return typeof doc === 'string' ? JSON.parse(doc) : doc;
  }

  /**
   * حفظ لقطة كاملة. متسلسل: الكتابات لا تتداخل، وأحدث لقطة تنتظر
   * دورها خلف أي كتابة جارية. يعيد وعداً يكتمل عند وصول هذه اللقطة
   * (أو لقطة أحدث منها) إلى القاعدة.
   */
  save(doc) {
    const snapshot = JSON.stringify(doc);
    const run = async () => {
      await this.pool.query(
        `INSERT INTO wassalni_state (id, doc, version, updated_at)
         VALUES ($1, $2, 1, now())
         ON CONFLICT (id) DO UPDATE
           SET doc = EXCLUDED.doc,
               version = wassalni_state.version + 1,
               updated_at = now()`,
        [STATE_ID, snapshot],
      );
      this.lastError = null;
    };
    const p = this.writeChain.then(run, run);
    // السلسلة لا تنكسر عند خطأ: الخطأ يُسجَّل ويُعاد رميه لهذا الحفظ فقط
    this.writeChain = p.catch((e) => {
      this.lastError = e;
      console.error('postgres save failed:', e.message);
    });
    return p;
  }

  async flush() { await this.writeChain; }

  /** فحص صحة الاتصال بقاعدة البيانات (لمراقبة الأعطال). */
  async ping() { await this.pool.query('SELECT 1'); return true; }

  async saveUpload(name, mime, buf) {
    await this.pool.query(
      `INSERT INTO wassalni_uploads (name, mime, data_base64) VALUES ($1, $2, $3)
       ON CONFLICT (name) DO UPDATE SET mime = EXCLUDED.mime, data_base64 = EXCLUDED.data_base64`,
      [name, mime, buf.toString('base64')],
    );
  }

  async getUpload(name) {
    const r = await this.pool.query('SELECT mime, data_base64 FROM wassalni_uploads WHERE name = $1', [name]);
    if (!r.rows.length) return null;
    return { mime: r.rows[0].mime, data: Buffer.from(r.rows[0].data_base64, 'base64') };
  }

  async close() {
    await this.flush().catch(() => {});
    if (this.pool.end) await this.pool.end().catch(() => {});
  }
}

class JsonStorage {
  constructor(dbPath, uploadDir) {
    this.mode = 'json';
    this.persistent = false;
    this.dbPath = dbPath;
    this.uploadDir = uploadDir;
  }

  async init() { /* لا شيء */ }

  async load() {
    try {
      const raw = JSON.parse(fs.readFileSync(this.dbPath, 'utf8'));
      return raw && typeof raw === 'object' ? raw : null;
    } catch { return null; }
  }

  save(doc) {
    try {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
      const tmp = this.dbPath + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(doc, null, 1));
      fs.renameSync(tmp, this.dbPath);
    } catch (e) { console.error('db save failed', e.message); }
    return Promise.resolve();
  }

  async flush() { /* الحفظ متزامن */ }

  /** فحص صحة: مجلد ملف الحالة قابل للكتابة. */
  async ping() {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    fs.accessSync(path.dirname(this.dbPath), fs.constants.W_OK);
    return true;
  }

  async saveUpload(name, mime, buf) {
    fs.mkdirSync(this.uploadDir, { recursive: true });
    fs.writeFileSync(path.join(this.uploadDir, name), buf);
  }

  async getUpload(name) {
    const file = path.join(this.uploadDir, name);
    if (!fs.existsSync(file)) return null;
    return { mime: null, data: fs.readFileSync(file), file };
  }

  async close() { /* لا شيء */ }
}

/**
 * poolFactory اختياري للاختبار (pg-mem) — في الإنتاج يُبنى من DATABASE_URL.
 */
function createStorage({ databaseUrl, dbPath, uploadDir, poolFactory } = {}) {
  if (databaseUrl) {
    const pool = poolFactory ? poolFactory(databaseUrl) : pgPoolFromUrl(databaseUrl);
    return new PgStorage(pool);
  }
  return new JsonStorage(dbPath, uploadDir);
}

module.exports = { createStorage, PgStorage, JsonStorage, STATE_ID };
