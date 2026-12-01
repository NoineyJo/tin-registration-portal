// ---------------------------------------------------------------------------
//  Form definitions – mirror IRC forms TIN2 (Individual) and TIN1 (Non-Individual)
//  and the Taxpayer Guide 2016-TPG-TIN1-03. Edit labels/options here; the form
//  engine, review screen and officer dashboard all read from this file.
//
//  Field: { name, label, type, required, options, show(d), help, w:'full'|'third', ... }
//  types: text email tel date number select radio check checks textarea file info repeat
// ---------------------------------------------------------------------------
(function () {
  const o = (...a) => a.map(x => Array.isArray(x) ? { v: x[0], l: x[1] } : { v: x, l: x });
  const YN = o(['yes', 'Yes'], ['no', 'No']);
  const PROVINCES = o('Autonomous Region of Bougainville', 'Central', 'Chimbu (Simbu)', 'East New Britain',
    'East Sepik', 'Eastern Highlands', 'Enga', 'Gulf', 'Hela', 'Jiwaka', 'Madang', 'Manus', 'Milne Bay',
    'Morobe', 'National Capital District', 'New Ireland', 'Northern (Oro)', 'Southern Highlands', 'Western',
    'Western Highlands', 'West New Britain', 'West Sepik (Sandaun)', 'Outside PNG');
  const has = (d, k) => !!(d[k] && String(d[k]).trim());
  const DOCS_HELP = 'PDF, JPG or PNG, up to 5 MB each. You can select several files.';
  const TIN_PATTERN = { pattern: '^[0-9]{6,12}$', patternMsg: 'Enter digits only (no spaces).' };
  // SMS opt-in + mobile number. The number is checked with SMS.normalize (same rule as the database).
  const SMS_FIELDS = phoneField => [
    { name: 'sms_opt_in', label: 'Send me SMS (text message) updates when my application status changes', type: 'check', w: 'full', default: true },
    { name: 'sms_mobile', label: 'Mobile number for SMS', type: 'tel', required: true, w: 'third', show: d => !!d.sms_opt_in,
      help: 'PNG mobile, 8 digits, e.g. 7123 4567. Overseas numbers: start with + and the country code.',
      validate: v => window.SMS && !SMS.normalize(v) ? 'Enter a valid mobile number (8-digit PNG mobile, e.g. 7123 4567).' : null,
      copyFrom: phoneField },
  ];

  // =========================================================================
  //  TIN2 – INDIVIDUAL
  // =========================================================================
  const individual = {
    type: 'individual', code: 'TIN2', title: 'TIN Application – Individual',
    subtitle: 'Form TIN2 · Income Tax Act 1959 (as amended)',
    sections: [
      { id: 'reason', title: 'Reason for application', fields: [
        { name: 'reason', label: 'Reason for completing this form', type: 'radio', required: true, w: 'full',
          options: o(['register', 'Register an individual as a taxpayer'], ['change_contact', 'Change contact details'],
                     ['modify', 'Modify registration details'], ['close', 'Close an individual taxpayer file (e.g. deceased)']) },
        { name: 'existing_tin', label: 'Existing TIN', type: 'text', required: true, ...TIN_PATTERN,
          show: d => d.reason && d.reason !== 'register' },
        { name: 'modification', label: 'What would you like to change?', type: 'textarea', w: 'full', required: true,
          show: d => d.reason === 'modify' || d.reason === 'change_contact' },
      ]},

      { id: 'personal', title: 'Applicant details', fields: [
        { name: 'title', label: 'Title', type: 'select', required: true, w: 'third', options: o('Mr', 'Mrs', 'Ms', 'Other') },
        { name: 'title_other', label: 'If other, specify', type: 'text', w: 'third', show: d => d.title === 'Other', required: true },
        { name: 'sex', label: 'Sex', type: 'radio', required: true, w: 'third', options: o(['M', 'Male'], ['F', 'Female']) },
        { name: 'last_name', label: 'Last name (surname)', type: 'text', required: true, w: 'third' },
        { name: 'first_name', label: 'First name', type: 'text', required: true, w: 'third' },
        { name: 'middle_name', label: 'Middle name(s)', type: 'text', w: 'third' },
        { name: 'dob', label: 'Date of birth', type: 'date', required: true, past: true, w: 'third' },
        { name: 'dob_approx', label: 'Date of birth is approximate', type: 'check', w: 'third' },
        { name: 'place_of_birth', label: 'Place of birth (town / village)', type: 'text', required: true, w: 'third' },
        { name: 'province_of_birth', label: 'Province of birth', type: 'select', options: PROVINCES, w: 'third' },
        { name: 'nationality', label: 'Nationality', type: 'text', required: true, w: 'third', default: 'Papua New Guinean',
          list: ['Papua New Guinean', 'Australian', 'Filipino', 'Chinese', 'Malaysian', 'Indian', 'Fijian', 'Indonesian', 'Solomon Islander'] },
        { name: 'occupation', label: 'Occupation', type: 'text', w: 'third' },
        { name: 'marital_status', label: 'Marital status', type: 'radio', required: true, w: 'full',
          options: o('Single', 'Married', 'Defacto', 'Divorced', 'Widowed') },
        { name: 'maiden_name', label: 'Maiden name (if applicable)', type: 'text', w: 'third',
          show: d => d.sex === 'F' && d.marital_status && d.marital_status !== 'Single' },
        { name: 'mother_last_name', label: "Mother's last name", type: 'text', w: 'third' },
        { name: 'father_first_name', label: "Father's first name", type: 'text', w: 'third' },
        { name: 'father_last_name', label: "Father's last name", type: 'text', w: 'third' },
        { name: 'deceased_date', label: 'Date of death', type: 'date', past: true, w: 'third', required: true,
          show: d => d.reason === 'close' },
      ]},

      { id: 'contact', title: 'Contact details', fields: [
        { name: 'phone1', label: 'Phone number 1', type: 'tel', required: true, w: 'third' },
        { name: 'phone2', label: 'Phone number 2', type: 'tel', w: 'third' },
        { name: 'fax', label: 'Fax number', type: 'tel', w: 'third' },
        { name: 'work_phone', label: 'Work phone', type: 'tel', w: 'third' },
        { name: 'work_ext', label: 'Ext.', type: 'text', w: 'third' },
        { name: 'email', label: 'E-mail address', type: 'email', required: true, w: 'third',
          help: 'We send updates to this address. You also need it to check your application status.' },
        ...SMS_FIELDS('phone1'),
      ]},

      { id: 'identification', title: 'Identification (Proof of Identity)',
        intro: 'Provide at least one of: Passport, National ID Card or Driver\'s Licence (List A). Non-PNG citizens must provide passport details and a copy of the passport.',
        fields: [
        { type: 'info', html: '<b>Passport</b>', blue: true },
        { name: 'passport_no', label: 'Passport number', type: 'text', w: 'third' },
        { name: 'passport_issue', label: 'Issuance date', type: 'date', past: true, w: 'third', show: d => has(d, 'passport_no') },
        { name: 'passport_expiry', label: 'Expiration date', type: 'date', future: true, w: 'third', show: d => has(d, 'passport_no'), required: true },
        { name: 'passport_place', label: 'Place of issuance', type: 'text', w: 'third', show: d => has(d, 'passport_no') },
        { name: 'passport_country', label: 'Issuing country / nationality', type: 'text', w: 'third', show: d => has(d, 'passport_no') },
        { type: 'info', html: '<b>National ID Card</b>', blue: true },
        { name: 'nid_no', label: 'National ID card number', type: 'text', w: 'third' },
        { name: 'nid_issue', label: 'Issuance date', type: 'date', past: true, w: 'third', show: d => has(d, 'nid_no') },
        { name: 'nid_expiry', label: 'Expiration date', type: 'date', w: 'third', show: d => has(d, 'nid_no') },
        { type: 'info', html: '<b>Driver\'s Licence</b>', blue: true },
        { name: 'dl_no', label: "Driver's licence number", type: 'text', w: 'third' },
        { name: 'dl_place', label: 'Place of issuance', type: 'text', w: 'third', show: d => has(d, 'dl_no') },
        { name: 'dl_expiry', label: 'Expiration date', type: 'date', w: 'third', show: d => has(d, 'dl_no') },
        { type: 'info', html: '<b>Other documents</b>', blue: true },
        { name: 'birth_cert_no', label: 'Birth certificate number', type: 'text', w: 'third' },
        { name: 'birth_cert_place', label: 'Place of issuance', type: 'text', w: 'third', show: d => has(d, 'birth_cert_no') },
        { name: 'other_doc_no', label: 'Other document no. (Employee ID, Student ID …)', type: 'text', w: 'third' },
        { name: 'poi_files', label: 'Copy of your Passport / National ID / Driver\'s Licence', type: 'file', w: 'full', required: true,
          help: DOCS_HELP, show: d => has(d, 'passport_no') || has(d, 'nid_no') || has(d, 'dl_no') },
        { type: 'info', w: 'full', show: d => !(has(d, 'passport_no') || has(d, 'nid_no') || has(d, 'dl_no')),
          html: '<b>No Passport, National ID or Driver\'s Licence?</b> You must instead provide either <b>2 items from List B + 3 items from List C</b>, or <b>1 item from List B + 5 items from List C</b>, plus a photograph certified by a Commissioner for Oaths. ' +
                '<br><small><b>List B:</b> Birth certificate, employment ID, bank card, credit card, motor vehicle registration, bank statement, superannuation statement, electoral registration receipt, land title, IPA business name extract … ' +
                '<b>List C:</b> payslip, employment contract or letter, professional membership, statutory declaration, school invoice, loan agreement, residential lease, Telikom bill, club membership, qualifications …</small>' },
        { name: 'certified_photo', label: 'Certified photograph', type: 'file', required: true, help: DOCS_HELP,
          show: d => !(has(d, 'passport_no') || has(d, 'nid_no') || has(d, 'dl_no')) },
        { name: 'other_poi_files', label: 'List B and List C documents', type: 'file', required: true, help: DOCS_HELP,
          show: d => !(has(d, 'passport_no') || has(d, 'nid_no') || has(d, 'dl_no')) },
      ]},

      { id: 'residency', title: 'Residency and address', fields: [
        { name: 'resident', label: 'Are you a resident of Papua New Guinea?', type: 'radio', options: YN, required: true, w: 'full',
          help: 'Generally yes if you live in PNG, your domicile is PNG, or you were in PNG for more than half of the income year.' },
        { type: 'info', html: '<b>Home address</b>', blue: true, show: d => d.resident === 'yes' },
        { name: 'home_section', label: 'Section No.', type: 'text', w: 'third', show: d => d.resident === 'yes' },
        { name: 'home_lot', label: 'Lot No.', type: 'text', w: 'third', show: d => d.resident === 'yes' },
        { name: 'home_street', label: 'Street / suburb / district', type: 'text', w: 'third', required: true, show: d => d.resident === 'yes' },
        { name: 'home_city', label: 'City / town', type: 'text', w: 'third', required: true, show: d => d.resident === 'yes' },
        { name: 'home_province', label: 'Province', type: 'select', options: PROVINCES, w: 'third', required: true, show: d => d.resident === 'yes' },
        { name: 'home_country', label: 'Country', type: 'text', w: 'third', default: 'Papua New Guinea', show: d => d.resident === 'yes' },
        { type: 'info', html: '<b>Mailing address</b> – the address printed on your TIN certificate', blue: true, show: d => d.resident === 'yes' },
        { name: 'mail_same', label: 'Mailing address is the same as home address', type: 'check', w: 'full', show: d => d.resident === 'yes' },
        { name: 'mail_pobox', label: 'P.O. Box', type: 'text', w: 'third', show: d => d.resident === 'yes' && !d.mail_same },
        { name: 'mail_city', label: 'City / post office', type: 'text', w: 'third', required: true, show: d => d.resident === 'yes' && !d.mail_same },
        { name: 'mail_postcode', label: 'Post code', type: 'text', w: 'third', show: d => d.resident === 'yes' && !d.mail_same },
        { name: 'mail_province', label: 'Province', type: 'select', options: PROVINCES, w: 'third', show: d => d.resident === 'yes' && !d.mail_same },
        { name: 'mail_country', label: 'Country', type: 'text', w: 'third', default: 'Papua New Guinea', show: d => d.resident === 'yes' && !d.mail_same },
        { name: 'mail_care_of', label: 'Care of (C/-)', type: 'text', w: 'third', show: d => d.resident === 'yes' && !d.mail_same },
        { type: 'info', html: '<b>Foreign address</b> (non-residents)', blue: true, show: d => d.resident === 'no' },
        { name: 'foreign_address', label: 'Address', type: 'textarea', w: 'full', required: true, show: d => d.resident === 'no' },
        { name: 'foreign_city', label: 'City / post office', type: 'text', w: 'third', required: true, show: d => d.resident === 'no' },
        { name: 'foreign_postcode', label: 'Postal code', type: 'text', w: 'third', show: d => d.resident === 'no' },
        { name: 'foreign_country', label: 'Country', type: 'text', w: 'third', required: true, show: d => d.resident === 'no' },
      ]},

      { id: 'bank', title: 'Bank information',
        intro: 'If you hold a bank account you must provide its details. List other accounts in the comments box.',
        fields: [
        { name: 'has_bank', label: 'Do you hold a bank account?', type: 'radio', options: YN, required: true, w: 'full' },
        { name: 'bank_account_name', label: 'Account name', type: 'text', required: true, show: d => d.has_bank === 'yes' },
        { name: 'bank_account_no', label: 'Account number', type: 'text', required: true, show: d => d.has_bank === 'yes' },
        { name: 'bank_name', label: 'Bank', type: 'text', required: true, list: ['BSP', 'Kina Bank', 'Westpac PNG', 'ANZ PNG', 'TISA Bank', 'MiBank', 'Nationwide Microbank'], show: d => d.has_bank === 'yes', w: 'third' },
        { name: 'bank_branch', label: 'Branch', type: 'text', show: d => d.has_bank === 'yes', w: 'third' },
        { name: 'bank_city', label: 'City / post office', type: 'text', show: d => d.has_bank === 'yes', w: 'third' },
        { name: 'bank_other', label: 'Other bank accounts (optional)', type: 'textarea', w: 'full', show: d => d.has_bank === 'yes' },
        { type: 'info', html: '<b>Fiscal year</b> – only if different from the calendar year', blue: true },
        { name: 'fiscal_start', label: 'Start (DD/MM)', type: 'text', w: 'third', pattern: '^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])$', patternMsg: 'Use DD/MM, e.g. 01/07' },
        { name: 'fiscal_end', label: 'End (DD/MM)', type: 'text', w: 'third', pattern: '^(0[1-9]|[12][0-9]|3[01])/(0[1-9]|1[0-2])$', patternMsg: 'Use DD/MM, e.g. 30/06' },
      ]},

      { id: 'representative', title: 'Representative', fields: [
        { name: 'rep_type', label: 'Representative type', type: 'radio', required: true, w: 'full',
          options: o(['self', 'Self-representation'], ['tax_agent', 'Tax agent'], ['lawyer', 'Lawyer / Solicitor'], ['relative', 'Relative'], ['other', 'Other']) },
        { name: 'rep_name', label: 'Representative name', type: 'text', required: true, show: d => d.rep_type && d.rep_type !== 'self' },
        { name: 'rep_agent_no', label: 'Tax agent number', type: 'text', required: true, show: d => d.rep_type === 'tax_agent' },
        { name: 'rep_reason', label: 'Reason', type: 'radio', w: 'full', show: d => d.rep_type && d.rep_type !== 'self',
          options: o('Own preference', 'Minor', 'Deceased', 'Insolvent', 'Legally disabled') },
        { name: 'rep_phone1', label: 'Phone number 1', type: 'tel', w: 'third', show: d => d.rep_type && d.rep_type !== 'self' },
        { name: 'rep_phone2', label: 'Phone number 2', type: 'tel', w: 'third', show: d => d.rep_type && d.rep_type !== 'self' },
        { name: 'rep_email', label: 'E-mail address', type: 'email', w: 'third', show: d => d.rep_type && d.rep_type !== 'self' },
        { name: 'rep_send_corresp', label: 'Send correspondence to representative?', type: 'radio', options: YN, show: d => d.rep_type && d.rep_type !== 'self' },
        { name: 'rep_postal', label: "Representative's postal address", type: 'text', required: true, show: d => d.rep_send_corresp === 'yes' && d.rep_type !== 'self' },
        { name: 'rep_comments', label: 'Additional comments (optional)', type: 'textarea', w: 'full', show: d => d.rep_type && d.rep_type !== 'self' },
      ]},

      { id: 'activity', title: 'Business / activity information', fields: [
        { name: 'situation', label: 'Individual situation (tick all that apply)', type: 'checks', required: true, w: 'full',
          options: o(['investment', 'Investment income earner'], ['salary', 'Salary / wage earner'], ['sole_trader', 'Sole trader']) },
        { name: 'main_situation', label: 'Which is your main income-earning activity?', type: 'select', required: true,
          options: o(['investment', 'Investment income earner'], ['salary', 'Salary / wage earner'], ['sole_trader', 'Sole trader']),
          show: d => (d.situation || []).length > 1 },
        { name: 'occupation_activity', label: 'Nature of work / business activity', type: 'text', required: true,
          help: 'Printed on your certificate, e.g. "SALARY & WAGE EARNER", "RETAIL TRADE", "LAND TRANSPORT".' },
        { type: 'info', html: '<b>Sole trader details</b>', blue: true, show: d => (d.situation || []).includes('sole_trader') },
        { name: 'st_business_name', label: 'Business name', type: 'text', required: true, show: d => (d.situation || []).includes('sole_trader') },
        { name: 'st_employees', label: 'Do you have any employees?', type: 'radio', options: YN, required: true, show: d => (d.situation || []).includes('sole_trader') },
        { name: 'st_turnover', label: 'Projected annual turnover K250,000 or more?', type: 'radio', options: YN, required: true, show: d => (d.situation || []).includes('sole_trader') },
        { name: 'st_address', label: 'Business address (physical address, not P.O. Box)', type: 'text', w: 'full', required: true, show: d => (d.situation || []).includes('sole_trader') },
        { name: 'activity_start', label: 'Start date of business / activity', type: 'date', past: true, w: 'third' },
        { name: 'activity_end', label: 'End date (if ceased)', type: 'date', w: 'third' },
        { name: 'importer', label: 'Importer', type: 'check', w: 'third', show: d => (d.situation || []).includes('sole_trader') },
        { name: 'exporter', label: 'Exporter', type: 'check', w: 'third', show: d => (d.situation || []).includes('sole_trader') },
      ]},

      { id: 'declaration', title: 'Declaration', fields: [
        { type: 'info', w: 'full', html: 'I declare that the information that I have provided is true and correct in every detail and discloses a full and complete statement of the facts. I understand that the law imposes heavy penalties for false and misleading statements.' },
        { name: 'declaration', label: 'I agree with the declaration above', type: 'check', required: true, w: 'full' },
        { name: 'signed_name', label: 'Full name (electronic signature)', type: 'text', required: true },
      ]},
    ],
    validate(d) {
      const e = [];
      const citizen = /papua|png/i.test(d.nationality || '');
      if (d.reason === 'register' && !citizen && !has(d, 'passport_no'))
        e.push(['identification', 'Non-PNG citizens must provide passport details.']);
      if (d.signed_name && d.first_name && d.last_name) {
        const n = d.signed_name.toLowerCase();
        if (!n.includes(d.last_name.toLowerCase().trim())) e.push(['declaration', 'The signature name should match your name.']);
      }
      return e;
    },
    poiChecklist: ['Identity document sighted and matches applicant', 'Document not expired',
                   'Name / date of birth match ID', 'Non-citizen: passport copy attached',
                   'No existing TIN found for this person (duplicate check)', 'Contact details verified'],
    summary: d => ({ name: [d.last_name, d.first_name].filter(Boolean).join(', ') + (d.middle_name ? ' ' + d.middle_name : ''), email: d.email }),
  };

  // =========================================================================
  //  TIN1 – NON-INDIVIDUAL
  // =========================================================================
  const AUTH_TITLES = o('Public Officer', 'Director', 'General Manager', 'Trustee', 'Partner');
  const CONTACT_TITLES = o('Accountant', 'Administrative Manager', 'Director', 'General Manager', 'Lawyer', 'Manager', 'Managing Director', 'Public Officer', 'Other');
  const ENTITY_TYPES = o('Association (including Clubs)', 'Authorised Superannuation Fund', 'Business Group',
    'Church / Religious Organisation', 'Company', 'Co-operative Society', 'Foreign Aid Organisation / NGO',
    'Foreign Govt Body (incl. Embassy)', 'Government Department (including Public Authority)', 'Incorporated Land Group',
    'Joint Venture', 'Partnership', 'Savings & Loan Society', 'Trust', 'Unit Trust');
  // From the Taxpayer Guide "POI requirements for non-individuals" (M = mandatory)
  const ENTITY_DOCS = {
    'Company': ['Certificate of Incorporation (IPA or DCI) – or foreign certificate for non-resident companies', 'Company Extract (if registered through IPA)'],
    'Association (including Clubs)': ['Certificate of Incorporation of Association (M)', 'Company Extract (M)'],
    'Authorised Superannuation Fund': ['Certificate of Incorporation (IPA) (M)', 'Certificate of Registration & Incorporation (M)', 'Company Extract (M)'],
    'Business Group': ['Certificate of Incorporation of Business (M)', 'Company Extract (M)'],
    'Church / Religious Organisation': ['Certificate of Incorporation of Association'],
    'Co-operative Society': ['Certificate of Incorporation (DCI) (M)'],
    'Foreign Aid Organisation / NGO': ['Certificate of Incorporation of Association'],
    'Foreign Govt Body (incl. Embassy)': ['Previous TFN (if any)', 'Letter of establishment / accreditation'],
    'Government Department (including Public Authority)': ['Certificate of Incorporation (IPA) or establishing Act', 'Company Extract (if any)'],
    'Incorporated Land Group': ['Certificate of Incorporation of Business (M)', 'Company Extract (M)'],
    'Joint Venture': ['Joint Venture Agreement (M)', 'Certificate of Incorporation (IPA)'],
    'Partnership': ['Partnership Agreement (M)', 'Business Name Extract', 'Certificate of Registration of Business'],
    'Trust': ['Trust Deed (M)'], 'Unit Trust': ['Trust Deed (M)'],
    'Savings & Loan Society': ['Certificate of Incorporation / Registration (M)'],
  };

  const nonIndividual = {
    type: 'non_individual', code: 'TIN1', title: 'TIN Application – Non-Individual',
    subtitle: 'Form TIN1 · Companies, partnerships, trusts, associations and other entities',
    sections: [
      { id: 'reason', title: 'Reason for application', fields: [
        { name: 'reason', label: 'Reason for completing this form', type: 'radio', required: true, w: 'full',
          options: o(['register', 'Register an enterprise as a taxpayer'], ['change_contact', 'Change contact details'],
                     ['modify', 'Modify registration details'], ['close', 'Close an enterprise taxpayer file (e.g. winding up)']) },
        { name: 'existing_tin', label: 'Existing TIN', type: 'text', required: true, ...TIN_PATTERN, show: d => d.reason && d.reason !== 'register' },
        { name: 'modification', label: 'Type of modification (e.g. change of ownership)', type: 'textarea', w: 'full', required: true,
          show: d => d.reason === 'modify' || d.reason === 'change_contact' },
      ]},

      { id: 'enterprise', title: 'Enterprise information', fields: [
        { name: 'entity_type', label: 'Enterprise type', type: 'select', options: ENTITY_TYPES, required: true },
        { name: 'main_enterprise', label: 'Main enterprise?', type: 'radio', options: YN, required: true,
          help: 'Yes if you only have one enterprise or this is the parent. No if it is a subsidiary of a larger group.' },
        { name: 'registered_name', label: 'Registered name (as registered with IPA)', type: 'text', required: true, w: 'full' },
        { name: 'trading_name', label: 'Trading name (if different)', type: 'text', w: 'full' },
        { name: 'business_reg_date', label: 'Business registration date (IPA)', type: 'date', past: true, w: 'third' },
        { name: 'activity_start', label: 'Business activity start date', type: 'date', past: true, w: 'third', required: true },
        { name: 'close_date', label: 'Close date', type: 'date', w: 'third', required: true, show: d => d.reason === 'close' },
      ]},

      { id: 'contacts', title: 'Contact information', fields: [
        { type: 'info', w: 'full', html: 'The main contact is the person responsible for tax affairs and <b>must be</b> the Public Officer, a Director, the General Manager, a Trustee or a Partner. <b>Tax agents cannot be the main contact.</b>' },
        { name: 'main_contact_name', label: 'Main contact name', type: 'text', required: true },
        { name: 'main_contact_title', label: 'Main contact title', type: 'select', options: AUTH_TITLES, required: true },
        { name: 'main_contact_email', label: 'Main contact e-mail', type: 'email', required: true, w: 'third' },
        { name: 'main_contact_phone1', label: 'Phone number 1', type: 'tel', required: true, w: 'third' },
        { name: 'main_contact_phone2', label: 'Phone number 2', type: 'tel', w: 'third' },
        ...SMS_FIELDS('main_contact_phone1'),
        { type: 'info', html: '<b>Second contact</b> (optional)', blue: true },
        { name: 'second_contact_name', label: 'Second contact name', type: 'text' },
        { name: 'second_contact_title', label: 'Contact title', type: 'select', options: CONTACT_TITLES, show: d => has(d, 'second_contact_name') },
        { name: 'second_contact_title_other', label: 'Other (specify)', type: 'text', show: d => d.second_contact_title === 'Other' },
        { name: 'second_contact_email', label: 'E-mail', type: 'email', w: 'third', show: d => has(d, 'second_contact_name') },
        { name: 'second_contact_phone1', label: 'Phone number 1', type: 'tel', w: 'third', show: d => has(d, 'second_contact_name') },
        { name: 'second_contact_phone2', label: 'Phone number 2', type: 'tel', w: 'third', show: d => has(d, 'second_contact_name') },
      ]},

      { id: 'agent', title: 'Tax agent details', intro: 'If you do not use a tax agent, answer "No" and continue.', fields: [
        { name: 'has_agent', label: 'Do you use a tax agent?', type: 'radio', options: YN, required: true, w: 'full' },
        { name: 'agent_name', label: 'Tax agent (business name)', type: 'text', required: true, show: d => d.has_agent === 'yes' },
        { name: 'agent_no', label: 'Tax agent number', type: 'text', required: true, show: d => d.has_agent === 'yes' },
        { name: 'agent_contact', label: 'Tax agent contact name', type: 'text', show: d => d.has_agent === 'yes' },
        { name: 'agent_email', label: 'E-mail', type: 'email', show: d => d.has_agent === 'yes', w: 'third' },
        { name: 'agent_phone', label: 'Phone number', type: 'tel', show: d => d.has_agent === 'yes', w: 'third' },
        { name: 'agent_for', label: 'Use this agent for', type: 'checks', options: o('Income Tax', 'G.S.T.', 'Salary & Wages Tax', 'Other'), show: d => d.has_agent === 'yes', w: 'full', required: true },
      ]},

      { id: 'identification', title: 'Enterprise identification', fields: [
        { type: 'info', html: '<b>Company Extract</b> (IPA)', blue: true },
        { name: 'extract_no', label: 'Company extract number', type: 'text', w: 'third' },
        { name: 'extract_issue', label: 'Issuance date', type: 'date', past: true, w: 'third', show: d => has(d, 'extract_no') },
        { name: 'extract_place', label: 'Place of issuance', type: 'text', w: 'third', show: d => has(d, 'extract_no'), help: 'For Port Moresby write "POM".' },
        { type: 'info', html: '<b>Certificate of Incorporation / Registration of Business Name</b>', blue: true },
        { name: 'cert_reg_no', label: 'Certificate number', type: 'text', w: 'third' },
        { name: 'cert_reg_issue', label: 'Issuance date', type: 'date', past: true, w: 'third', show: d => has(d, 'cert_reg_no') },
        { name: 'cert_reg_place', label: 'Place of issuance', type: 'text', w: 'third', show: d => has(d, 'cert_reg_no') },
        { name: 'cert_reg_authority', label: 'Issuing authority', type: 'text', w: 'third', default: 'Investment Promotion Authority', show: d => has(d, 'cert_reg_no') },
        { type: 'info', w: 'full', show: d => !!d.entity_type,
          html: d => '<b>Documents required for "' + d.entity_type + '":</b><ul class="tight">' +
            (ENTITY_DOCS[d.entity_type] || ['Official establishing documents']).map(x => '<li>' + x + '</li>').join('') +
            '</ul><small>(M) = mandatory. Also attach Articles of Incorporation / Association or other documents that establish the organisation.</small>' },
        { name: 'entity_docs', label: 'Upload enterprise documents', type: 'file', required: true, w: 'full', help: DOCS_HELP },
      ]},

      { id: 'head_office', title: 'Head office details', fields: [
        { name: 'ho_section', label: 'Section No.', type: 'text', w: 'third' },
        { name: 'ho_lot', label: 'Lot No.', type: 'text', w: 'third' },
        { name: 'ho_street', label: 'Street / suburb / district', type: 'text', w: 'third', required: true },
        { name: 'ho_pobox', label: 'P.O. Box', type: 'text', w: 'third' },
        { name: 'ho_city', label: 'City / post office', type: 'text', w: 'third', required: true },
        { name: 'ho_postcode', label: 'Post code', type: 'text', w: 'third' },
        { name: 'ho_province', label: 'Province', type: 'select', options: PROVINCES, w: 'third', required: true },
        { name: 'ho_country', label: 'Country', type: 'text', w: 'third', default: 'Papua New Guinea', required: true },
        { name: 'ho_care_of', label: 'Care of (C/-)', type: 'text', w: 'third' },
        { name: 'ho_contact_name', label: 'Head office contact name', type: 'text' },
        { name: 'ho_contact_title', label: 'Contact title', type: 'select', options: CONTACT_TITLES },
        { name: 'ho_email', label: 'E-mail', type: 'email', w: 'third' },
        { name: 'ho_phone1', label: 'Phone number 1', type: 'tel', w: 'third' },
        { name: 'ho_phone2', label: 'Phone number 2', type: 'tel', w: 'third' },
      ]},

      { id: 'activities', title: 'Enterprise activities', fields: [
        { name: 'main_activity', label: 'Main activity', type: 'text', required: true, w: 'full',
          help: 'The activity that earns the most revenue. Printed on the certificate, e.g. "LAND TRANSPORT".' },
        { name: 'other_activity1', label: 'Other activity (if applicable)', type: 'text' },
        { name: 'other_activity2', label: 'Other activity (if applicable)', type: 'text' },
        { name: 'employees', label: 'Number of employees (incl. casual / temporary)', type: 'number', required: true, min: 0, w: 'third' },
        { name: 'importer', label: 'Importer', type: 'check', w: 'third' },
        { name: 'exporter', label: 'Exporter', type: 'check', w: 'third' },
        { type: 'info', html: '<b>Investment licences</b> – extractive industries only', blue: true },
        { name: 'has_licence', label: 'Does the enterprise hold an investment licence?', type: 'radio', options: YN, w: 'full' },
        { name: 'licence_no', label: 'Investment licence number', type: 'text', required: true, show: d => d.has_licence === 'yes' },
        { name: 'licence_type', label: 'Trade type', type: 'select', required: true, show: d => d.has_licence === 'yes',
          options: o('Gas License', 'Oil License', 'Mining License - Non-Precious Metals', 'Mining License - Precious Metals') },
        { name: 'licence_start', label: 'Start date', type: 'date', show: d => d.has_licence === 'yes', w: 'third' },
        { name: 'licence_end', label: 'End date', type: 'date', show: d => d.has_licence === 'yes', w: 'third' },
      ]},

      { id: 'bank', title: 'Bank information', fields: [
        { name: 'bank_accounts', type: 'repeat', label: 'Bank accounts', itemLabel: 'Account', min: 1, max: 6, fields: [
          { name: 'account_no', label: 'Account number', type: 'text', required: true, w: 'third' },
          { name: 'bank', label: 'Bank', type: 'text', required: true, w: 'third', list: ['BSP', 'Kina Bank', 'Westpac PNG', 'ANZ PNG', 'TISA Bank', 'MiBank'] },
          { name: 'branch', label: 'Branch', type: 'text', w: 'third' },
          { name: 'city', label: 'City / post office', type: 'text', w: 'third' },
          { name: 'province', label: 'Province', type: 'select', options: PROVINCES, w: 'third' },
        ]},
      ]},

      { id: 'owners', title: 'Shareholders, partners & directors', fields: [
        { type: 'info', w: 'full', html: 'List <b>resident</b> shareholders / partners / trustees. Publicly-traded companies tick the box instead. All resident shareholders and all directors must have their own TIN (form TIN2).' },
        { name: 'public_company', label: 'This is a publicly-traded company', type: 'check', w: 'full' },
        { name: 'shareholders', type: 'repeat', label: 'Resident shareholders / partners / trustees', itemLabel: 'Shareholder', min: 0, max: 20,
          show: d => !d.public_company, fields: [
          { name: 'surname', label: 'Surname / main trading name', type: 'text', required: true, w: 'third' },
          { name: 'given', label: 'Given names / registered name', type: 'text', required: true, w: 'third' },
          { name: 'tin', label: 'TIN', type: 'text', w: 'third', ...TIN_PATTERN },
          { name: 'shares', label: 'Number of shares', type: 'number', min: 0, w: 'third' },
          { name: 'percent', label: '% ownership', type: 'number', min: 0, max: 100, w: 'third' },
        ]},
        { name: 'directors', type: 'repeat', label: 'Directors (resident and non-resident)', itemLabel: 'Director', min: 0, max: 20, fields: [
          { name: 'surname', label: 'Surname', type: 'text', required: true, w: 'third' },
          { name: 'given', label: 'Given names', type: 'text', required: true, w: 'third' },
          { name: 'tin', label: 'TIN', type: 'text', w: 'third', ...TIN_PATTERN },
        ]},
        { name: 'director_docs', label: 'TIN2 forms / ID of directors & public officer (optional)', type: 'file', w: 'full', help: DOCS_HELP },
      ]},

      { id: 'declaration', title: 'Authorised person & declaration', fields: [
        { type: 'info', w: 'full', html: 'The person submitting this form must be authorised by the organisation, must be the Public Officer, a Director, the General Manager, a Trustee or a Partner, and must be a citizen of PNG. Tax agents may not sign on behalf of the authorised person.' },
        { name: 'auth_name', label: 'Authorised person – full name', type: 'text', required: true },
        { name: 'auth_title', label: 'Position', type: 'select', options: AUTH_TITLES, required: true },
        { name: 'auth_citizen', label: 'I confirm I am a citizen of Papua New Guinea', type: 'check', required: true, w: 'full' },
        { type: 'info', html: '<b>Authorised person\'s identification</b> – provide at least one', blue: true },
        { name: 'auth_passport_no', label: 'Passport number', type: 'text', w: 'third' },
        { name: 'auth_passport_expiry', label: 'Passport expiry', type: 'date', future: true, w: 'third', show: d => has(d, 'auth_passport_no') },
        { name: 'auth_nid_no', label: 'National ID card number', type: 'text', w: 'third' },
        { name: 'auth_dl_no', label: "Driver's licence number", type: 'text', w: 'third' },
        { name: 'auth_dl_place', label: 'Licence place of issuance', type: 'text', w: 'third', show: d => has(d, 'auth_dl_no') },
        { name: 'auth_birth_cert_no', label: 'Birth certificate number', type: 'text', w: 'third' },
        { name: 'auth_poi_files', label: "Copy of the authorised person's ID", type: 'file', required: true, w: 'full', help: DOCS_HELP },
        { type: 'info', w: 'full', html: 'I declare that the information that I have provided is true and correct in every detail and discloses a full and complete statement of the facts. I understand that the law imposes heavy penalties for false and misleading statements.' },
        { name: 'declaration', label: 'I agree with the declaration above', type: 'check', required: true, w: 'full' },
        { name: 'signed_name', label: 'Full name (electronic signature)', type: 'text', required: true },
      ]},
    ],
    validate(d) {
      const e = [];
      if (!(has(d, 'auth_passport_no') || has(d, 'auth_nid_no') || has(d, 'auth_dl_no') || has(d, 'auth_birth_cert_no')))
        e.push(['declaration', "Provide at least one identification number for the authorised person."]);
      if (d.reason === 'register' && !(has(d, 'extract_no') || has(d, 'cert_reg_no')) &&
          !['Foreign Govt Body (incl. Embassy)', 'Trust', 'Unit Trust', 'Joint Venture', 'Partnership'].includes(d.entity_type))
        e.push(['identification', 'Provide the Company Extract number or the Certificate of Incorporation / Registration number.']);
      if (!d.public_company && Array.isArray(d.shareholders)) {
        const tot = d.shareholders.reduce((s, r) => s + (parseFloat(r.percent) || 0), 0);
        if (tot > 100.01) e.push(['owners', 'Total % ownership cannot exceed 100% (currently ' + tot + '%).']);
      }
      return e;
    },
    poiChecklist: ['Certificate of Incorporation / Company Extract verified with IPA', 'Mandatory documents for enterprise type attached',
                   'Authorised person is Public Officer / Director / GM / Trustee / Partner', "Authorised person's ID sighted",
                   'Directors / resident shareholders hold TINs', 'No existing TIN for this entity (duplicate check)'],
    summary: d => ({ name: d.registered_name, email: d.main_contact_email }),
  };

  window.TIN_FORMS = { individual, non_individual: nonIndividual, PROVINCES, ENTITY_DOCS };
})();
