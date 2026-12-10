/**
 * KKU Event Scanner — standard connector (Google Apps Script)
 * ------------------------------------------------------------
 * Paste this file into any event's Google Sheet (Extensions > Apps Script),
 * run setup() once, then Deploy > New deployment > Web app
 * (Execute as: Me, Who has access: Anyone). Put the /exec URL in the
 * scanner link. Nothing in here is specific to one event: everything
 * event-specific lives in the "Config" tab of the Sheet.
 *
 * API (all responses are JSON: {ok:true, ...} or {ok:false, error:"..."})
 *   GET  ?action=config                       event settings for the scanner
 *   GET  ?action=lookup&id=REG001&session=S   one participant + their check-ins
 *   GET  ?action=search&q=somchai             up to 20 matches by name/phone/email/ID
 *   GET  ?action=roster                       all participants (for offline use)
 *   GET  ?action=stats                        counts per session
 *   POST {action:"checkin", id, session, items:[], staff, device, clientId, clientTime, source}
 *   Every call also carries &key=... when access_key is set in Config.
 */

var CONNECTOR_VERSION = '1.0.0';

var DEFAULT_CONFIG = {
  event_name: 'My event',
  participants_sheet: 'Participants',
  log_sheet: 'Check-in log',
  id_column: 'RegID',
  name_column: 'Name',
  display_fields: 'Name, Affiliation, Ticket type',
  search_fields: 'Name, Phone, Email',
  tag_field: 'Ticket type',
  tag_colors: '',
  sessions: '',
  items: '',
  status_field: '',
  status_ok_values: '',
  access_key: ''
};

var CONFIG_HELP = {
  event_name: 'Shown at the top of the scanner.',
  participants_sheet: 'Tab that holds one row per participant.',
  log_sheet: 'Tab where every check-in is recorded (created by setup).',
  id_column: 'Column holding the ID that is inside each QR code.',
  name_column: 'Column holding the person\'s display name.',
  display_fields: 'Columns shown to staff after a scan, comma separated.',
  search_fields: 'Columns used by the name/phone search, comma separated.',
  tag_field: 'Column whose value picks the coloured tag (e.g. ticket type).',
  tag_colors: 'value=colour pairs separated by ; e.g. Onsite=#1e6fd9; Workshop=#e07b00',
  sessions: 'Check-in points, comma separated (e.g. Day 1, Day 2). Blank = one check-in.',
  items: 'Things handed out at check-in, comma separated (e.g. Kit, Lunch). Blank = none.',
  status_field: 'Optional column to check (e.g. Payment). Blank = no check.',
  status_ok_values: 'Values of status_field that are OK, comma separated (e.g. Paid, Free).',
  access_key: 'Optional. If set, the scanner link must include &key=this value.'
};

var LOG_HEADERS = ['Timestamp', 'Session', 'ID', 'Name', 'Items given', 'Staff', 'Device',
                   'Client time', 'Client ID', 'Source', 'Duplicate'];

/* ---------------------------------------------------------------- entry points */

function doGet(e) {
  return respond_(function () {
    var p = (e && e.parameter) || {};
    var cfg = readConfig_();
    checkKey_(cfg, p.key);
    switch (p.action || 'config') {
      case 'config': return { config: publicConfig_(cfg) };
      case 'lookup': return lookup_(cfg, p.id, p.session);
      case 'search': return search_(cfg, p.q);
      case 'roster': return roster_(cfg);
      case 'stats':  return stats_(cfg);
      default: throw new Error('Unknown action: ' + p.action);
    }
  });
}

function doPost(e) {
  return respond_(function () {
    var body = {};
    if (e && e.postData && e.postData.contents) body = JSON.parse(e.postData.contents);
    var p = (e && e.parameter) || {};
    var cfg = readConfig_();
    checkKey_(cfg, body.key || p.key);
    var action = body.action || p.action;
    if (action === 'checkin') return checkin_(cfg, body);
    throw new Error('Unknown action: ' + action);
  });
}

/* ---------------------------------------------------------------- actions */

function lookup_(cfg, id, session) {
  id = norm_(id);
  if (!id) throw new Error('Missing id');
  var data = readParticipants_(cfg);
  var row = null;
  for (var i = 0; i < data.rows.length; i++) {
    if (norm_(data.rows[i][cfg.id_column]) === id) { row = data.rows[i]; break; }
  }
  if (!row) return { found: false, id: id };
  var history = readLog_(cfg).filter(function (r) { return norm_(r.ID) === id && r.Duplicate !== 'yes'; });
  return {
    found: true,
    person: personView_(cfg, row),
    checkins: history.map(function (r) {
      return { time: r.Timestamp, session: r.Session, items: r['Items given'], staff: r.Staff };
    }),
    alreadyCheckedIn: history.some(function (r) { return sameSession_(r.Session, session); })
  };
}

function search_(cfg, q) {
  q = String(q || '').trim().toLowerCase();
  if (q.length < 2) throw new Error('Type at least 2 characters');
  var qDigits = q.replace(/\D/g, '');
  var data = readParticipants_(cfg);
  var fields = [cfg.id_column].concat(cfg.search_fields);
  var out = [];
  for (var i = 0; i < data.rows.length && out.length < 20; i++) {
    var row = data.rows[i];
    var hit = fields.some(function (f) {
      var v = String(row[f] == null ? '' : row[f]).toLowerCase();
      if (v.indexOf(q) >= 0) return true;
      // phone numbers: match on digits only, ignoring dashes and spaces
      return qDigits.length >= 4 && v.replace(/\D/g, '').indexOf(qDigits) >= 0;
    });
    if (hit) out.push(personView_(cfg, row));
  }
  return { results: out };
}

function roster_(cfg) {
  var data = readParticipants_(cfg);
  var log = readLog_(cfg).filter(function (r) { return r.Duplicate !== 'yes'; });
  var done = {};
  log.forEach(function (r) { done[norm_(r.ID) + '|' + (r.Session || '')] = true; });
  return {
    people: data.rows.filter(function (r) { return norm_(r[cfg.id_column]); }).map(function (r) {
      var v = personView_(cfg, r);
      v.checkedSessions = (cfg.sessions.length ? cfg.sessions : ['']).filter(function (s) {
        return done[v.id + '|' + s];
      });
      return v;
    }),
    generatedAt: new Date().toISOString()
  };
}

function stats_(cfg) {
  var total = readParticipants_(cfg).rows.filter(function (r) { return norm_(r[cfg.id_column]); }).length;
  var seen = {};
  readLog_(cfg).forEach(function (r) {
    if (r.Duplicate === 'yes') return;
    var s = r.Session || '';
    seen[s] = seen[s] || {};
    seen[s][norm_(r.ID)] = true;
  });
  var sessions = cfg.sessions.length ? cfg.sessions : [''];
  return {
    total: total,
    sessions: sessions.map(function (s) {
      return { session: s, checkedIn: Object.keys(seen[s] || {}).length };
    })
  };
}

function checkin_(cfg, b) {
  var id = norm_(b.id);
  if (!id) throw new Error('Missing id');
  var session = b.session || '';
  if (cfg.sessions.length && cfg.sessions.indexOf(session) < 0) {
    throw new Error('Unknown session: ' + session);
  }
  var lock = LockService.getDocumentLock();
  lock.waitLock(20000);
  try {
    var data = readParticipants_(cfg);
    var row = null;
    for (var i = 0; i < data.rows.length; i++) {
      if (norm_(data.rows[i][cfg.id_column]) === id) { row = data.rows[i]; break; }
    }
    if (!row) return { found: false, id: id };

    var log = readLog_(cfg);
    // Same phone retrying the same queued scan: don't write twice.
    if (b.clientId) {
      var prior = log.filter(function (r) { return r['Client ID'] === String(b.clientId); })[0];
      if (prior) return { found: true, recorded: false, replay: true, duplicate: prior.Duplicate === 'yes', person: personView_(cfg, row) };
    }
    var earlier = log.filter(function (r) {
      return norm_(r.ID) === id && sameSession_(r.Session, session) && r.Duplicate !== 'yes';
    });
    var duplicate = earlier.length > 0;
    var items = (b.items || []).filter(function (it) { return cfg.items.indexOf(it) >= 0; });
    logSheet_(cfg).appendRow([
      new Date(), session, id, String(row[cfg.name_column] || ''), items.join(', '),
      String(b.staff || ''), String(b.device || ''), String(b.clientTime || ''),
      String(b.clientId || ''), String(b.source || 'online'), duplicate ? 'yes' : ''
    ]);
    return {
      found: true,
      recorded: true,
      duplicate: duplicate,
      firstCheckin: duplicate ? { time: earlier[0].Timestamp, staff: earlier[0].Staff } : null,
      person: personView_(cfg, row)
    };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------------------------------------------------------- setup helpers */

/** Run once from the Apps Script editor. Creates Config and Check-in log tabs if missing. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cfgSheet = ss.getSheetByName('Config');
  if (!cfgSheet) {
    cfgSheet = ss.insertSheet('Config');
    var rows = [['Setting', 'Value', 'What it does']];
    Object.keys(DEFAULT_CONFIG).forEach(function (k) {
      rows.push([k, DEFAULT_CONFIG[k], CONFIG_HELP[k] || '']);
    });
    cfgSheet.getRange(1, 1, rows.length, 3).setValues(rows);
    cfgSheet.setFrozenRows(1);
  }
  var cfg = readConfig_();
  if (!ss.getSheetByName(cfg.participants_sheet)) {
    var ps = ss.insertSheet(cfg.participants_sheet);
    var headers = [cfg.id_column].concat(cfg.display_fields, cfg.search_fields)
      .filter(function (h, i, a) { return h && a.indexOf(h) === i; });
    ps.getRange(1, 1, 1, headers.length).setValues([headers]);
    ps.setFrozenRows(1);
  }
  logSheet_(cfg);
  return 'Setup done. Now Deploy > New deployment > Web app.';
}

/* ---------------------------------------------------------------- internals */

function respond_(fn) {
  var out;
  try {
    out = fn();
    out.ok = true;
  } catch (err) {
    out = { ok: false, error: String(err && err.message || err) };
  }
  out.connector = CONNECTOR_VERSION;
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function readConfig_() {
  var cfg = {};
  Object.keys(DEFAULT_CONFIG).forEach(function (k) { cfg[k] = DEFAULT_CONFIG[k]; });
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Config');
  if (sh) {
    sh.getDataRange().getValues().slice(1).forEach(function (r) {
      var k = String(r[0] || '').trim();
      if (k) cfg[k] = String(r[1] == null ? '' : r[1]).trim();
    });
  }
  cfg.display_fields = list_(cfg.display_fields);
  cfg.search_fields = list_(cfg.search_fields);
  cfg.sessions = list_(cfg.sessions);
  cfg.items = list_(cfg.items);
  cfg.status_ok_values = list_(cfg.status_ok_values).map(function (v) { return v.toLowerCase(); });
  cfg.tag_colors_map = {};
  String(cfg.tag_colors || '').split(';').forEach(function (pair) {
    var i = pair.indexOf('=');
    if (i > 0) cfg.tag_colors_map[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  });
  return cfg;
}

function publicConfig_(cfg) {
  return {
    eventName: cfg.event_name,
    idColumn: cfg.id_column,
    nameColumn: cfg.name_column,
    displayFields: cfg.display_fields,
    tagField: cfg.tag_field,
    tagColors: cfg.tag_colors_map,
    sessions: cfg.sessions,
    items: cfg.items,
    statusField: cfg.status_field,
    keyRequired: !!cfg.access_key
  };
}

function checkKey_(cfg, key) {
  if (cfg.access_key && String(key || '') !== cfg.access_key) throw new Error('Wrong or missing key');
}

function readParticipants_(cfg) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(cfg.participants_sheet);
  if (!sh) throw new Error('No tab named "' + cfg.participants_sheet + '"');
  return tableToObjects_(sh.getDataRange().getValues());
}

function readLog_(cfg) {
  return tableToObjects_(logSheet_(cfg).getDataRange().getValues()).rows;
}

function logSheet_(cfg) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(cfg.log_sheet);
  if (!sh) {
    sh = ss.insertSheet(cfg.log_sheet);
    sh.getRange(1, 1, 1, LOG_HEADERS.length).setValues([LOG_HEADERS]);
    sh.setFrozenRows(1);
  }
  return sh;
}

function tableToObjects_(values) {
  if (!values.length) return { headers: [], rows: [] };
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var rows = values.slice(1).map(function (r) {
    var o = {};
    headers.forEach(function (h, i) {
      var v = r[i];
      o[h] = (v instanceof Date) ? v.toISOString() : v;
    });
    return o;
  });
  return { headers: headers, rows: rows };
}

function personView_(cfg, row) {
  var fields = {};
  cfg.display_fields.forEach(function (f) { fields[f] = row[f] == null ? '' : String(row[f]); });
  var tag = cfg.tag_field ? String(row[cfg.tag_field] || '') : '';
  var view = {
    id: norm_(row[cfg.id_column]),
    name: String(row[cfg.name_column] || ''),
    fields: fields,
    tag: tag,
    tagColor: cfg.tag_colors_map[tag] || ''
  };
  if (cfg.status_field) {
    var s = String(row[cfg.status_field] || '');
    view.status = s;
    view.statusOk = cfg.status_ok_values.length === 0 || cfg.status_ok_values.indexOf(s.toLowerCase()) >= 0;
  }
  return view;
}

function list_(s) {
  if (Array.isArray(s)) return s;
  return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(String);
}

function norm_(v) { return String(v == null ? '' : v).trim().toUpperCase(); }

function sameSession_(a, b) { return String(a || '') === String(b || ''); }
