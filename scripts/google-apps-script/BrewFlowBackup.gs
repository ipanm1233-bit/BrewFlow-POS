/**
 * ============================================================================
 * BrewFlow POS -> Google Sheets Backup & Arsip Bulanan
 * ============================================================================
 * Siklus bulanan:
 *   - Setiap tanggal 1 dan 2 pukul 02:00 WIB, script membuat backup lengkap
 *     semua tabel ke Google Spreadsheet baru.
 *   - HANYA jika backup selesai tanpa error, script memanggil RPC
 *     `purge_archived_monthly_data` (butuh file SQL
 *     supabase/20261224_p4_monthly_archive_purge.sql sudah dijalankan Owner).
 *   - RPC tersebut menghapus data transaksional sebelum awal bulan berjalan.
 *     Validasi hari 1/2 WIB, role Owner, dan konfirmasi dilakukan di database.
 *   - Jika backup gagal/ada tabel error, PURGE TIDAK DIJALANKAN.
 *   - `backupAll()` manual hanya membuat backup (tidak menghapus data).
 *
 * Cara pakai singkat:
 *   1. Buat Google Spreadsheet baru -> Extensions -> Apps Script.
 *   2. Ganti isi Code.gs dengan file ini.
 *   3. Set timezone project ke Asia/Jakarta (Project Settings).
 *   4. Isi Script Properties (Project Settings -> Script Properties):
 *        SUPABASE_URL          = https://<project>.supabase.co
 *        SUPABASE_ANON_KEY     = anon public key
 *        BACKUP_USERNAME       = akun khusus backup (role Owner)
 *        BACKUP_PASSWORD       = password akun backup
 *        RETENTION_DAYS        = 365 (opsional, masa simpan file backup)
 *        ENABLE_MONTHLY_PURGE  = true (opsional; isi false untuk backup saja)
 *   5. Jalankan fungsi setup() sekali.
 *   6. Jalankan testLogin() untuk memastikan koneksi.
 *   7. Backup + purge otomatis berjalan tanggal 1 & 2 pukul 02:00 WIB.
 *
 * Jangan pernah memakai service_role key di script ini.
 * ============================================================================
 */

var P = PropertiesService.getScriptProperties();

/**
 * Supabase Project URL harus berupa:
 *   https://<project-ref>.supabase.co
 * Bukan dashboard URL, bukan URL /rest/v1, bukan pooler.
 */
function normalizeSupabaseUrl_(raw) {
  var value = String(raw || '').trim().replace(/^["']|["']$/g, '');
  value = value.replace(/\/+$/, '');
  value = value.replace(/\/rest\/v1$/i, '');
  value = value.replace(/\/auth\/v1$/i, '');
  return value.replace(/\/+$/, '');
}

var CONFIG = {
  url: normalizeSupabaseUrl_(P.getProperty('SUPABASE_URL')),
  key: (P.getProperty('SUPABASE_ANON_KEY') || '').trim(),
  username: (P.getProperty('BACKUP_USERNAME') || '').trim(),
  password: (P.getProperty('BACKUP_PASSWORD') || '').trim(),
  folderId: (P.getProperty('BACKUP_FOLDER_ID') || '').trim(),
  retentionDays: Number(P.getProperty('RETENTION_DAYS') || 365),
  enableMonthlyPurge: (P.getProperty('ENABLE_MONTHLY_PURGE') || 'true').toLowerCase() !== 'false',
  pageSize: 1000,
  maxRows: 200000,
  maxCellChars: 45000
};

/**
 * Daftar tabel yang dibackup.
 * `select` sengaja tidak memakai `*` untuk tabel sensitif/berukuran besar.
 * `password_hash`, token sesi, dan logo base64 TIDAK ikut dibackup.
 */
var TABLES = [
  { name: 'categories', select: 'id,name,icon_name,sort_order', order: 'sort_order.asc' },
  { name: 'menus', select: 'id,category_id,name,description,image_url,selling_price,is_available,visual_tone,created_at', order: 'name.asc' },
  { name: 'menu_recipes', select: 'id,menu_id,inventory_item_id,quantity_needed', order: 'menu_id.asc' },
  { name: 'inventory_items', select: 'id,name,sku,category_type,expense_category,unit,current_stock,min_stock_threshold,last_purchase_price,asset_condition,updated_at', order: 'name.asc' },
  { name: 'orders', select: '*', order: 'created_at.asc' },
  { name: 'order_items', select: '*', order: 'id.asc' },
  { name: 'daily_order_counters', select: '*', order: 'order_date.asc' },
  { name: 'customers', select: '*', order: 'created_at.asc' },
  { name: 'vouchers', select: '*', order: 'created_at.asc' },
  { name: 'member_redemption_logs', select: '*', order: 'redeemed_at.asc' },
  { name: 'membership_program_settings', select: '*', order: 'id.asc' },
  { name: 'purchases', select: '*', order: 'purchase_date.asc' },
  { name: 'purchase_items', select: '*', order: 'id.asc' },
  { name: 'vendors', select: '*', order: 'name.asc' },
  { name: 'restock_requests', select: '*', order: 'created_at.asc' },
  { name: 'cashier_shifts', select: '*', order: 'started_at.asc' },
  { name: 'petty_cash_transactions', select: '*', order: 'transaction_date.asc' },
  { name: 'petty_cash_weekly_budgets', select: '*', order: 'week_start.asc' },
  { name: 'stock_opname_schedules', select: '*', order: 'id.asc' },
  { name: 'stock_opname_logs', select: '*', order: 'completed_at.asc' },
  { name: 'stock_opname_details', select: '*', order: 'id.asc' },
  { name: 'operational_notifications', select: '*', order: 'created_at.asc' },
  { name: 'whatsapp_logs', select: '*', order: 'sent_at.asc' },
  { name: 'employee_allowance_quotas', select: '*', order: 'employee_id.asc' },
  { name: 'employee_allowance_logs', select: '*', order: 'consumed_at.asc' },
  { name: 'shift_calibrations', select: '*', order: 'created_at.asc' },
  { name: 'store_videos', select: '*', order: 'sort_order.asc' },
  { name: 'employees', rpc: 'get_all_employees_for_owner', rpcKey: 'employees' },
  { name: 'login_audit_logs', select: '*', order: 'logged_in_at.asc' },
  { name: 'store_settings',
    select: 'id,shop_name,address,phone,customer_service_contact,tax_enabled,tax_percent,tax_label,' +
      'receipt_paper_width,receipt_header_text,receipt_footer_text,receipt_show_logo,' +
      'receipt_show_cashier_and_table,receipt_show_member_info,receipt_show_customer_service,' +
      'printer_connection_type,printer_device_name,printer_network_ip,printer_network_port,' +
      'printer_network_bridge_url,printer_baud_rate,printer_auto_cut,printer_open_cash_drawer,' +
      'printer_auto_print_after_payment,printer_copies,whatsapp_gateway_provider,whatsapp_gateway_url,' +
      'whatsapp_owner_phone,whatsapp_manager_phone,whatsapp_auto_receipt,whatsapp_auto_opname_reminder,' +
      'whatsapp_auto_low_stock,whatsapp_auto_shift_alert,whatsapp_auto_restock_request,' +
      'whatsapp_auto_periodic_recap,whatsapp_periodic_recap_hours,owner_login_alert_email,updated_at',
    order: 'id.asc' }
];

function log_(message) {
  try { Logger.log(message); } catch (e) { /* noop */ }
}

function ensureFolder_() {
  if (CONFIG.folderId) {
    try { return DriveApp.getFolderById(CONFIG.folderId); } catch (e) { /* recreate */ }
  }
  var folder = DriveApp.createFolder('BrewFlow Backups');
  P.setProperty('BACKUP_FOLDER_ID', folder.getId());
  CONFIG.folderId = folder.getId();
  return folder;
}

function assertConfig_() {
  var missing = [];
  if (!CONFIG.url) missing.push('SUPABASE_URL');
  if (!CONFIG.key) missing.push('SUPABASE_ANON_KEY');
  if (!CONFIG.username) missing.push('BACKUP_USERNAME');
  if (!CONFIG.password) missing.push('BACKUP_PASSWORD');
  if (missing.length) {
    throw new Error('Lengkapi Script Properties: ' + missing.join(', '));
  }
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(CONFIG.url)) {
    throw new Error(
      'SUPABASE_URL tidak valid: ' + CONFIG.url +
      '\nGunakan format https://<project-ref>.supabase.co tanpa /rest/v1, tanpa tanda kutip, dan tanpa spasi.'
    );
  }
}

/**
 * Login memakai RPC resmi. Token hanya disimpan di memori selama backup.
 */
function loginToSupabase_() {
  assertConfig_();
  var response = UrlFetchApp.fetch(CONFIG.url + '/rest/v1/rpc/authenticate_employee_username', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: CONFIG.key,
      Authorization: 'Bearer ' + CONFIG.key,
      'x-client-info': 'brewflow-backup'
    },
    payload: JSON.stringify({
      p_username: CONFIG.username,
      p_password: CONFIG.password
    }),
    muteHttpExceptions: true
  });

  var code = response.getResponseCode();
  var body = response.getContentText();
  if (code !== 200) {
    throw new Error('Login HTTP ' + code + ': ' + body.slice(0, 300));
  }

  var data = JSON.parse(body);
  if (!data || data.status !== 'ok' || !data.session_token) {
    throw new Error('Login gagal: ' + (data && data.message ? data.message : body.slice(0, 300)));
  }
  return data.session_token;
}

function fetchTable_(token, table, select, order) {
  var rows = [];
  var offset = 0;

  while (true) {
    var params = {
      select: select || '*',
      limit: String(CONFIG.pageSize),
      offset: String(offset)
    };
    if (order) params.order = order;

    var query = Object.keys(params).map(function (key) {
      return encodeURIComponent(key) + '=' + encodeURIComponent(params[key]);
    }).join('&');

    var response = UrlFetchApp.fetch(CONFIG.url + '/rest/v1/' + table + '?' + query, {
      headers: {
        apikey: CONFIG.key,
        Authorization: 'Bearer ' + CONFIG.key,
        'x-client-info': 'brewflow-backup; bf-sess=' + token
      },
      muteHttpExceptions: true
    });

    var code = response.getResponseCode();
    var body = response.getContentText();
    if (code !== 200) {
      throw new Error(table + ' HTTP ' + code + ': ' + body.slice(0, 300));
    }

    var page = JSON.parse(body);
    if (!Array.isArray(page)) {
      throw new Error(table + ': response bukan array.');
    }

    rows = rows.concat(page);
    if (page.length < CONFIG.pageSize) break;

    offset += CONFIG.pageSize;
    if (offset > CONFIG.maxRows) {
      throw new Error(table + ': melebihi batas ' + CONFIG.maxRows + ' baris.');
    }
  }

  return rows;
}

function fetchRpcRows_(token, rpcName, key) {
  var response = UrlFetchApp.fetch(CONFIG.url + '/rest/v1/rpc/' + rpcName, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: CONFIG.key,
      Authorization: 'Bearer ' + CONFIG.key,
      'x-client-info': 'brewflow-backup; bf-sess=' + token
    },
    payload: '{}',
    muteHttpExceptions: true
  });

  var code = response.getResponseCode();
  var body = response.getContentText();
  if (code !== 200) {
    throw new Error(rpcName + ' HTTP ' + code + ': ' + body.slice(0, 300));
  }

  var data = JSON.parse(body);
  if (!data || data.ok !== true) {
    throw new Error(rpcName + ': ' + (data && data.error ? data.error : 'gagal membaca data'));
  }
  return data[key] || [];
}

function normalizeCell_(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && value.length > CONFIG.maxCellChars) {
    return value.slice(0, CONFIG.maxCellChars) + '...[dipotong]';
  }
  return value;
}

function writeTable_(spreadsheet, tableName, rows) {
  var sheet = spreadsheet.insertSheet(tableName);

  if (!rows.length) {
    sheet.getRange(1, 1).setValue('(kosong)');
    return 0;
  }

  var headers = [];
  var seen = {};
  rows.forEach(function (row) {
    Object.keys(row).forEach(function (key) {
      if (!seen[key]) {
        seen[key] = true;
        headers.push(key);
      }
    });
  });

  var values = [headers];
  rows.forEach(function (row) {
    values.push(headers.map(function (key) { return normalizeCell_(row[key]); }));
  });

  var chunkSize = 500;
  for (var i = 0; i < values.length; i += chunkSize) {
    var part = values.slice(i, i + chunkSize);
    sheet.getRange(i + 1, 1, part.length, headers.length).setValues(part);
  }

  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
  return rows.length;
}

function cleanupOldBackups_(folder) {
  var cutoff = new Date(Date.now() - CONFIG.retentionDays * 24 * 60 * 60 * 1000);
  var files = folder.getFiles();
  while (files.hasNext()) {
    var file = files.next();
    var name = file.getName();
    if (name.indexOf('BrewFlow Backup ') === 0 && file.getDateCreated() < cutoff) {
      file.setTrashed(true);
    }
  }
}

function setupMonthlyTriggers_() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    var handler = trigger.getHandlerFunction();
    if (handler === 'backupAll' || handler === 'monthlyArchiveAndPurge') {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  [1, 2].forEach(function (dayOfMonth) {
    ScriptApp.newTrigger('monthlyArchiveAndPurge')
      .timeBased()
      .everyMonths(1)
      .onMonthDay(dayOfMonth)
      .atHour(2)
      .inTimezone('Asia/Jakarta')
      .create();
  });
}

/**
 * Jalankan sekali setelah Script Properties diisi.
 */
function setup() {
  assertConfig_();
  var folder = ensureFolder_();

  var token = loginToSupabase_();
  var check = UrlFetchApp.fetch(CONFIG.url + '/rest/v1/menus?select=id&limit=1', {
    headers: {
      apikey: CONFIG.key,
      Authorization: 'Bearer ' + CONFIG.key,
      'x-client-info': 'brewflow-backup; bf-sess=' + token
    },
    muteHttpExceptions: true
  });
  if (check.getResponseCode() !== 200) {
    throw new Error('Login berhasil, tetapi baca menus gagal: ' + check.getContentText().slice(0, 300));
  }

  setupMonthlyTriggers_();
  var message =
    'Backup & arsip bulanan siap.\nFolder: ' + folder.getName() +
    '\nJadwal: tanggal 1 & 2 pukul 02:00 WIB.' +
    '\nPurge otomatis: ' + (CONFIG.enableMonthlyPurge ? 'AKTIF (hanya setelah backup sukses)' : 'NONAKTIF');
  log_(message);
  try { SpreadsheetApp.getUi().alert(message); } catch (e) { /* standalone script */ }
}

/**
 * Tes koneksi tanpa membuat spreadsheet.
 */
function testLogin() {
  var token = loginToSupabase_();
  var menus = fetchTable_(token, 'menus', 'id,name,selling_price', 'name.asc');
  var inventory = fetchTable_(token, 'inventory_items', 'id,name,current_stock', 'name.asc');
  var message = 'Koneksi OK. Menu: ' + menus.length + ', inventori: ' + inventory.length;
  log_(message);
  try { SpreadsheetApp.getUi().alert(message); } catch (e) { /* standalone script */ }
}

/**
 * Backup lengkap. Dipanggil manual atau oleh trigger harian.
 */
function backupAll() {
  var token = loginToSupabase_();
  var folder = ensureFolder_();
  var now = new Date();
  var timezone = Session.getScriptTimeZone();
  var name = 'BrewFlow Backup ' + Utilities.formatDate(now, timezone, 'yyyy-MM-dd HHmm');

  var spreadsheet = SpreadsheetApp.create(name);
  DriveApp.getFileById(spreadsheet.getId()).moveTo(folder);

  var info = [
    ['Waktu', Utilities.formatDate(now, timezone, 'yyyy-MM-dd HH:mm:ss')],
    ['Spreadsheet', spreadsheet.getUrl()],
    ['', '']
  ];
  var totalRows = 0;
  var errors = 0;

  TABLES.forEach(function (table) {
    try {
      var rows = table.rpc
        ? fetchRpcRows_(token, table.rpc, table.rpcKey)
        : fetchTable_(token, table.name, table.select, table.order);
      var count = writeTable_(spreadsheet, table.name, rows);
      totalRows += count;
      info.push([table.name, count]);
    } catch (err) {
      errors += 1;
      info.push([table.name, 'ERROR: ' + (err && err.message ? err.message : String(err))]);
      log_('ERROR ' + table.name + ': ' + err);
    }
  });

  var infoSheet = spreadsheet.insertSheet('_info', 0);
  infoSheet.getRange(1, 1, info.length, 2).setValues(info);
  infoSheet.getRange(1, 1, 1, 2).setFontWeight('bold');
  infoSheet.setFrozenRows(1);
  infoSheet.getRange('B2').setFormula('=HYPERLINK("' + spreadsheet.getUrl() + '","Buka spreadsheet")');

  cleanupOldBackups_(folder);

  var result = {
    url: spreadsheet.getUrl(),
    spreadsheetId: spreadsheet.getId(),
    rows: totalRows,
    errors: errors,
    tables: TABLES.length
  };
  log_('Backup selesai: ' + JSON.stringify(result));
  return result;
}

/**
 * Panggil RPC purge arsip bulanan. Validasi role Owner, tanggal 1-2 WIB,
 * cutoff awal bulan, dan proteksi shift open dilakukan di database.
 */
function purgeArchivedData_(token) {
  var response = UrlFetchApp.fetch(CONFIG.url + '/rest/v1/rpc/purge_archived_monthly_data', {
    method: 'post',
    contentType: 'application/json',
    headers: {
      apikey: CONFIG.key,
      Authorization: 'Bearer ' + CONFIG.key,
      'x-client-info': 'brewflow-backup; bf-sess=' + token
    },
    payload: JSON.stringify({ p_confirm: true }),
    muteHttpExceptions: true
  });

  var code = response.getResponseCode();
  var body = response.getContentText();
  if (code !== 200) {
    throw new Error(
      'purge_archived_monthly_data HTTP ' + code + ': ' + body.slice(0, 300) +
      '\nPastikan file supabase/20261224_p4_monthly_archive_purge.sql sudah dijalankan Owner.'
    );
  }

  var data = JSON.parse(body);
  if (!data || data.ok !== true) {
    throw new Error(
      'Purge ditolak: ' + (data && data.error ? data.error : body.slice(0, 300))
    );
  }
  return data;
}

function writePurgeInfo_(spreadsheetId, purge) {
  if (!spreadsheetId) return;
  var spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  var infoSheet = spreadsheet.getSheetByName('_info') || spreadsheet.insertSheet('_info', 0);
  var startRow = Math.max(1, infoSheet.getLastRow() + 2);
  var rows = [
    ['Purge arsip bulanan', 'BERHASIL'],
    ['Waktu purge (WIB)', purge.executed_at || '-'],
    ['Cutoff arsip (WIB)', purge.cutoff || '-'],
    ['Total baris dihapus', purge.total_deleted || 0],
    ['Rincian tabel dihapus', JSON.stringify(purge.deleted || {})]
  ];
  infoSheet.getRange(startRow, 1, rows.length, 2).setValues(rows);
  infoSheet.getRange(startRow, 1, 1, 2).setFontWeight('bold');
}

/**
 * Siklus bulanan tanggal 1 & 2:
 * 1) Backup lengkap semua tabel
 * 2) Jika backup 0 error dan purge diizinkan, panggil RPC purge
 * 3) Catat hasil purge ke tab _info spreadsheet backup terkait
 */
function monthlyArchiveAndPurge() {
  var now = new Date();
  var wibDay = Number(Utilities.formatDate(now, 'Asia/Jakarta', 'd'));
  var wibDate = Utilities.formatDate(now, 'Asia/Jakarta', 'yyyy-MM-dd');
  if (wibDay !== 1 && wibDay !== 2) {
    var skipped = {
      skipped: true,
      reason: 'Bukan tanggal 1 atau 2 WIB (' + wibDate + '). Backup & purge tidak dijalankan.'
    };
    log_(JSON.stringify(skipped));
    return skipped;
  }

  var backup = backupAll();
  if (backup.errors > 0) {
    var aborted = {
      backedUp: true,
      purged: false,
      reason: 'Backup memiliki ' + backup.errors + ' error. Purge dibatalkan demi keamanan data.',
      backup: backup
    };
    log_(JSON.stringify(aborted));
    return aborted;
  }

  if (!CONFIG.enableMonthlyPurge) {
    var disabled = {
      backedUp: true,
      purged: false,
      reason: 'ENABLE_MONTHLY_PURGE=false. Hanya backup yang dijalankan.',
      backup: backup
    };
    log_(JSON.stringify(disabled));
    return disabled;
  }

  var token = loginToSupabase_();
  var purge = purgeArchivedData_(token);
  try {
    writePurgeInfo_(backup.spreadsheetId, purge);
  } catch (err) {
    log_('Gagal menulis info purge ke spreadsheet: ' + err);
  }

  var result = {
    backedUp: true,
    purged: true,
    backup: backup,
    purge: purge
  };
  log_('Arsip bulanan selesai: ' + JSON.stringify(result));
  return result;
}

/**
 * Menu manual di Google Spreadsheet (jika script di-bind ke spreadsheet).
 */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('BrewFlow')
      .addItem('Backup sekarang', 'backupNow')
      .addItem('Backup + purge bulanan (tgl 1-2)', 'runMonthlyArchiveNow')
      .addItem('Tes koneksi', 'testLogin')
      .addToUi();
  } catch (e) { /* standalone script */ }
}

function backupNow() {
  var result = backupAll();
  try {
    SpreadsheetApp.getUi().alert(
      'Backup selesai.\nBaris: ' + result.rows + '\nError: ' + result.errors + '\n\n' + result.url
    );
  } catch (e) { /* standalone script */ }
}

function runMonthlyArchiveNow() {
  var result = monthlyArchiveAndPurge();
  var message = result.skipped
    ? result.reason
    : result.purged
      ? 'Backup & purge selesai.\nBaris backup: ' + result.backup.rows +
        '\nBaris dihapus: ' + result.purge.total_deleted +
        '\n\n' + result.backup.url
      : 'Backup selesai, purge tidak dijalankan.\n' + (result.reason || '') +
        '\n\n' + (result.backup ? result.backup.url : '');
  try { SpreadsheetApp.getUi().alert(message); } catch (e) { /* standalone script */ }
}
