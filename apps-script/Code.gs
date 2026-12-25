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
  tag_labels: '',
  sessions: '',
  items: '',
  status_field: '',
  status_ok_values: '',
  access_key: '',
  id_prefix: 'EV',
  pin_column: ''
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
  tag_labels: 'Optional words shown on the band instead of the value, e.g. Online=ONLINE ONLY. Same format as tag_colors.',
  sessions: 'Check-in points, comma separated (e.g. Day 1, Day 2). Blank = one check-in.',
  items: 'Things handed out at check-in, comma separated (e.g. Kit, Lunch). Blank = none.',
  status_field: 'Optional column to check (e.g. Payment). Blank = no check.',
  status_ok_values: 'Values of status_field that are OK, comma separated (e.g. Paid, Free).',
  access_key: 'Optional. If set, the scanner link must include &key=this value.',
  id_prefix: 'Start of new IDs made by "Fill missing IDs", e.g. TDCS gives TDCS-7K3QX.',
  pin_column: 'Optional column with a 6-digit PIN. Staff can type the PIN instead of scanning. Fill missing IDs also fills PINs.'
};

var TIME_ZONE = 'Asia/Bangkok';   // check-in times are written in this zone

var ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0/O, 1/I to avoid misreading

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
  var row = findRow_(cfg, readParticipants_(cfg), id);
  if (!row) return { found: false, id: id };
  id = norm_(row[cfg.id_column]);   // a PIN was typed: switch to the real ID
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
      if (cfg.pin_column) v.pin = norm_(r[cfg.pin_column]);   // lets staff type a PIN while offline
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
    var row = findRow_(cfg, readParticipants_(cfg), id);
    if (!row) return { found: false, id: id };
    id = norm_(row[cfg.id_column]);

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
      new Date(), session, id, text_(row[cfg.name_column]), items.join(', '),
      text_(b.staff), text_(b.device), text_(b.clientTime),
      text_(b.clientId), text_(b.source || 'online'), duplicate ? 'yes' : ''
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

/** Adds an "Event Scanner" menu to the Sheet. */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Event Scanner')
    .addItem('Set up tabs', 'setup')
    .addItem('Check sheet', 'checkSheet')
    .addItem('Fill missing IDs', 'fillMissingIds')
    .addToUi();
}

/**
 * Checks that the Sheet has everything the scanner needs.
 * Returns {errors:[], warnings:[], people:n}. Errors stop the scanner working;
 * warnings are worth fixing before the event.
 */
function checkSheet() {
  var report = validate_();
  var text = report.errors.length || report.warnings.length
    ? ['Errors:'].concat(report.errors.length ? report.errors : ['none'])
        .concat(['', 'Warnings:'], report.warnings.length ? report.warnings : ['none']).join('\n')
    : 'All good. ' + report.people + ' participants ready for check-in.';
  alert_('Event Scanner check', text);
  return report;
}

function validate_() {
  var errors = [], warnings = [];
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Config')) errors.push('No "Config" tab. Run "Set up tabs".');
  if (ss.getSpreadsheetTimeZone() !== TIME_ZONE) warnings.push('Sheet time zone is ' + ss.getSpreadsheetTimeZone() + ', so check-in times will be wrong. Run "Set up tabs" or change it in File > Settings.');
  var cfg = readConfig_();
  var sh = ss.getSheetByName(cfg.participants_sheet);
  if (!sh) {
    errors.push('No participants tab named "' + cfg.participants_sheet + '".');
    return { errors: errors, warnings: warnings, people: 0 };
  }
  var data = tableToObjects_(sh.getDataRange().getValues());
  var has = function (c) { return data.headers.indexOf(c) >= 0; };
  [['id_column', cfg.id_column], ['name_column', cfg.name_column]].forEach(function (p) {
    if (!has(p[1])) errors.push(p[0] + ': column "' + p[1] + '" is not in the header row.');
  });
  cfg.display_fields.concat(cfg.search_fields).forEach(function (c) {
    if (!has(c)) warnings.push('Column "' + c + '" in display_fields or search_fields is not in the header row.');
  });
  if (cfg.tag_field && !has(cfg.tag_field)) warnings.push('tag_field: column "' + cfg.tag_field + '" is not in the header row.');
  if (cfg.pin_column && !has(cfg.pin_column)) errors.push('pin_column: column "' + cfg.pin_column + '" is not in the header row.');
  if (cfg.status_field && !has(cfg.status_field)) errors.push('status_field: column "' + cfg.status_field + '" is not in the header row.');
  if (cfg.status_field && !cfg.status_ok_values.length) warnings.push('status_field is set but status_ok_values is blank, so nobody is flagged.');
  if (errors.length) return { errors: errors, warnings: warnings, people: 0 };

  var seen = {}, pins = {}, people = 0, blank = 0, guessable = 0, noPin = 0;
  data.rows.forEach(function (r, i) {
    var rowNo = i + 2;
    var id = norm_(r[cfg.id_column]);
    var named = String(r[cfg.name_column] || '').trim();
    if (!id && !named) return;                       // empty row
    if (!id) { blank++; return; }
    people++;
    if (!named) warnings.push('Row ' + rowNo + ': ID ' + id + ' has no name.');
    if (seen[id]) errors.push('ID ' + id + ' is used twice, rows ' + seen[id] + ' and ' + rowNo + '.');
    else seen[id] = rowNo;
    if (cfg.pin_column) {
      var pin = norm_(r[cfg.pin_column]);
      if (!pin) noPin++;
      else if (pins[pin]) errors.push('PIN ' + pin + ' is used twice, rows ' + pins[pin] + ' and ' + rowNo + '.');
      else pins[pin] = rowNo;
      if (pin && seen[pin]) errors.push('PIN ' + pin + ' on row ' + rowNo + ' is the same as an ID.');
    }
    if (/\s/.test(id)) errors.push('Row ' + rowNo + ': ID "' + id + '" contains a space.');
    if (/^[A-Z]*-?0*\d{1,4}$/.test(id)) guessable++;
    if (cfg.tag_field) {
      var tag = String(r[cfg.tag_field] || '');
      if (!tag) warnings.push('Row ' + rowNo + ': ' + cfg.tag_field + ' is blank.');
      else if (Object.keys(cfg.tag_colors_map).length && !cfg.tag_colors_map[tag]) warnings.push('Row ' + rowNo + ': "' + tag + '" has no colour in tag_colors.');
    }
  });
  if (blank) errors.push(blank + ' row(s) have a name but no ID. Use "Fill missing IDs".');
  if (noPin) errors.push(noPin + ' row(s) have no PIN. Use "Fill missing IDs".');
  if (guessable) warnings.push(guessable + ' ID(s) look sequential, e.g. TDCS-0001, which anyone could guess. "Fill missing IDs" makes random ones.');
  if (!people) warnings.push('No participants yet.');
  return { errors: errors, warnings: uniq_(warnings), people: people };
}

/** Gives every participant row that has a name but no ID a random, unique ID. */
function fillMissingIds() {
  var cfg = readConfig_();
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(cfg.participants_sheet);
  if (!sh) throw new Error('No tab named "' + cfg.participants_sheet + '"');
  var values = sh.getDataRange().getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var idCol = headers.indexOf(cfg.id_column), nameCol = headers.indexOf(cfg.name_column);
  if (idCol < 0 || nameCol < 0) throw new Error('Header row needs "' + cfg.id_column + '" and "' + cfg.name_column + '"');
  var pinCol = cfg.pin_column ? headers.indexOf(cfg.pin_column) : -1;
  if (cfg.pin_column && pinCol < 0) throw new Error('Header row needs "' + cfg.pin_column + '"');
  var used = {};
  values.slice(1).forEach(function (r) {
    if (norm_(r[idCol])) used[norm_(r[idCol])] = true;
    if (pinCol >= 0 && norm_(r[pinCol])) used[norm_(r[pinCol])] = true;
  });
  var made = 0, madePins = 0;
  for (var i = 1; i < values.length; i++) {
    if (!String(values[i][nameCol] || '').trim()) continue;
    if (!norm_(values[i][idCol])) {
      var id;
      do { id = newId_(cfg.id_prefix); } while (used[id]);
      used[id] = true;
      sh.getRange(i + 1, idCol + 1, 1, 1).setValues([[id]]);
      made++;
    }
    if (pinCol >= 0 && !norm_(values[i][pinCol])) {
      var pin;
      do { pin = String(100000 + Math.floor(Math.random() * 900000)); } while (used[pin]);
      used[pin] = true;
      sh.getRange(i + 1, pinCol + 1, 1, 1).setValues([[pin]]);
      madePins++;
    }
  }
  alert_('Event Scanner', made + ' new ID(s)' + (pinCol >= 0 ? ' and ' + madePins + ' PIN(s)' : '') + ' added.');
  return made;
}

function newId_(prefix) {
  var s = '';
  for (var i = 0; i < 5; i++) s += ID_ALPHABET.charAt(Math.floor(Math.random() * ID_ALPHABET.length));
  return (String(prefix || 'EV').trim().toUpperCase() + '-' + s);
}

function alert_(title, text) {
  try { SpreadsheetApp.getUi().alert(title, text, SpreadsheetApp.getUi().ButtonSet.OK); }
  catch (e) { Logger.log(title + '\n' + text); }   // no UI when run from the editor or a trigger
}

function uniq_(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }

/** Run once from the Apps Script editor. Creates Config and Check-in log tabs if missing. */
function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (ss.getSpreadsheetTimeZone() !== TIME_ZONE) ss.setSpreadsheetTimeZone(TIME_ZONE);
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
  cfg.tag_colors_map = pairs_(cfg.tag_colors);
  cfg.tag_labels_map = pairs_(cfg.tag_labels);
  return cfg;
}

function pairs_(text) {
  var map = {};
  String(text || '').split(';').forEach(function (pair) {
    var i = pair.indexOf('=');
    if (i > 0) map[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
  });
  return map;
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
    tag: cfg.tag_labels_map[tag] || tag,
    tagColor: cfg.tag_colors_map[tag] || ''
  };
  if (cfg.status_field) {
    var s = String(row[cfg.status_field] || '');
    view.status = s;
    view.statusOk = cfg.status_ok_values.length === 0 || cfg.status_ok_values.indexOf(s.toLowerCase()) >= 0;
  }
  return view;
}

/** Finds a participant by ID, or by PIN when pin_column is set. */
function findRow_(cfg, data, key) {
  var i;
  for (i = 0; i < data.rows.length; i++) if (norm_(data.rows[i][cfg.id_column]) === key) return data.rows[i];
  if (cfg.pin_column) {
    for (i = 0; i < data.rows.length; i++) if (norm_(data.rows[i][cfg.pin_column]) === key) return data.rows[i];
  }
  return null;
}

/** Names and staff input go into the log as plain text: a leading = + - @ must not run as a formula. */
function text_(v) {
  v = String(v == null ? '' : v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function list_(s) {
  if (Array.isArray(s)) return s;
  return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(String);
}

function norm_(v) { return String(v == null ? '' : v).trim().toUpperCase(); }

function sameSession_(a, b) { return String(a || '') === String(b || ''); }
