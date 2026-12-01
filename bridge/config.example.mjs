// ---------------------------------------------------------------------------
//  Core tax bridge configuration (isolated server). Copy to config.mjs.
//
//  !! Column names marked "ASK ICT" are placeholders. Replace them with the
//  !! real column headings of the SIGTAS extract and the SIGTAS batch-upload layout.
// ---------------------------------------------------------------------------
import { DEFAULT_BATCH_COLUMNS } from './src/bridge.mjs';

export default {
  pollSeconds: 15,                 // how often to look for new applications / files

  // ---- The isolated server's copy of SIGTAS registrations ----------------
  core: {
    type: 'mirror',                // local SQLite copy, rebuilt from each daily extract
    file: './data/sigtas-mirror.db',
    extract: {
      delimiter: ',',
      // SIGTAS extract column headings (ASK ICT). Only TIN is mandatory; the more
      // identity columns are included, the better the duplicate checks.
      columns: {
        tin: 'TIN',
        taxpayer_type: 'TAXPAYER_TYPE',        // individual vs entity
        name: 'TAXPAYER_NAME',
        last_name: 'LAST_NAME', first_name: 'FIRST_NAME', dob: 'DATE_OF_BIRTH',
        nid: 'NID_NO', passport: 'PASSPORT_NO', dl: 'DL_NO',
        extract_no: 'IPA_EXTRACT_NO', cert_reg_no: 'INCORP_CERT_NO', trading_name: 'TRADING_NAME',
        portal_ref: 'PORTAL_REF',              // best: SIGTAS keeps the portal reference from the batch file
        certificate_no: 'CERTIFICATE_NO',      // optional: certificate number printed by SIGTAS
        reg_date: 'REGISTRATION_DATE',         // needed for matching when PORTAL_REF is not available
        status: 'STATUS',
      },
      individualTypes: ['I', 'IND', 'INDIVIDUAL'],   // TAXPAYER_TYPE values that mean "individual"
    },
  },

  // ---- Daily SIGTAS extract ----------------------------------------------
  extract: {
    inbox: './inbox',              // drop the extract here (e.g. SIGTAS_EXTRACT_20261202.csv)
    filePattern: '\\.csv$',        // processed files move to inbox/processed (or inbox/failed)
  },
  extractMinRatio: 0.5,            // refuse an extract with < 50% of the previous row count (likely truncated)

  // ---- Nightly batch file for the SIGTAS upload --------------------------
  batch: {
    outbox: './outbox',            // batch files are written here for the SIGTAS overnight upload
    exportAt: '17:30',             // server local time; leave empty to export only with --export
    filePrefix: 'IRC_TIN_PORTAL_',
    delimiter: ',',
    columns: DEFAULT_BATCH_COLUMNS, // replace with the SIGTAS batch-upload layout (ASK ICT)
    // e.g. columns: [['REF_NO','ref'], ['SURNAME','last_name'], ['GIVEN_NAMES', a => `${a.first_name} ${a.middle_name}`.trim()], …]
  },
};

// Alternatives:
//  * The copy lives in IRC's own database (loaded by an ICT job): use
//      core: { type: 'sql', dialect: 'oracle' | 'mssql' | 'postgres', connection: {…},
//              duplicateChecks: { individual: [{ label, needs, sql }], non_individual: [...] },
//              lookupByRef: 'SELECT TIN, CERTIFICATE_NO FROM … WHERE PORTAL_REF = :ref' }
//    and run  node src/bridge.mjs --reconcile  after each load.
//  * Testing without any SIGTAS data:  core: { type: 'mock', file: './mock-core-taxpayers.json' }
