const fields = (...entries) => entries.map(([key, label, type = 'text', options]) => ({ key, label, type, options }));
const workflow = ['Pending', 'Processing', 'Approved', 'Released'];
const cases = ['Filed', 'Mediation', 'Settled', 'Unsettled', 'Referred'];
const sectors = ['Senior citizen', 'PWD', 'Solo parent', 'Youth', 'Lactating mother', 'LGBTQIA+'];
const resident = ['residentId', 'Resident number', 'resident'];
const documentFields = [resident, ['contact', 'Phone or email'], ['purpose', 'Purpose'], ['address', 'Address'], ['date', 'Request date', 'date'], ['details', 'Additional details', 'long']];
const businessFields = [['owner', 'Owner'], ['address', 'Business location'], resident, ['details', 'Business activity', 'long']];
const health = (label, ...entries) => ({ label, linked: true, fields: fields(resident, ['date', 'Record date', 'date'], ...entries) });
const documentType = (label, ...entries) => ({ label, print: true, statuses: workflow, fields: fields(...documentFields, ...entries) });

export const groups = [
  { label: 'Overview', modules: {
    dashboard: { label: 'Dashboard', special: true }
  }},
  { label: 'Residents & Digital ID', modules: {
    residents: { label: 'Resident Registry', statuses: ['Unverified', 'Verified'], fields: fields(
      ['gender', 'Gender', 'select', ['Female', 'Male', 'Nonbinary', 'Other', 'Prefer not to say']],
      ['birthDate', 'Date of birth', 'date'], ['contact', 'Phone or email'], ['address', 'Address', 'long'],
      ['residence', 'Residence details'], ['employment', 'Employment'], ['income', 'Income'],
      ['governmentIds', 'Government IDs', 'long'], ['family', 'Family and household contacts', 'long'],
      ['emergencyContact', 'Emergency contact'], ['sector', 'Sectors', 'multi', sectors], ['photo', 'ID photo', 'photo']
    )}
  }},
  { label: 'Documents & Permits', modules: {
    clearances: documentType('Barangay Clearances', ['clearanceType', 'Clearance purpose', 'select', ['Employment', 'Residency', 'Loan', 'Bank', 'Bail bond', 'Pelco', 'Calson Water', 'Moving out', 'Other']]),
    indigency: documentType('Certificates of Indigency', ['assistance', 'Assistance', 'select', ['Medical', 'Burial', 'Educational', 'Financial', 'Other']]),
    businesses: { label: 'Business Registrations', fields: fields(...businessFields) },
    'business-clearance': documentType('Business Clearances', ['business', 'Business registration number', 'business'], ['application', 'Application', 'select', ['New', 'Renewal', 'Temporary']]),
    liquor: documentType('Liquor Permits', ['business', 'Business registration number', 'business']),
    signboards: documentType('Signboard Permits', ['business', 'Business registration number', 'business'], ['wording', 'Signboard wording', 'long']),
    requests: documentType('Other Service Requests')
  }},
  { label: 'Peace & Order', modules: {
    blotters: { label: 'Blotters', print: true, statuses: cases, fields: fields(['complainant', 'Complainant'], ['respondent', 'Respondent'], ['date', 'Date of complaint', 'date'], ['details', 'Incident details', 'long']) },
    settlements: { label: 'Amicable Settlements', print: true, statuses: ['Filed', 'Settled', 'Unsettled', 'Referred'], fields: fields(['blotter', 'Original blotter number', 'blotter'], ['date', 'Settlement date', 'date'], ['terms', 'Agreement or referral details', 'long']) }
  }},
  { label: 'Community', modules: {
    pets: { label: 'Pet Registrations', fields: fields(resident, ['species', 'Species'], ['breed', 'Breed'], ['vaccination', 'Rabies vaccination date', 'date']) },
    events: { label: 'Events & Programs', fields: fields(['organizer', 'Organizer'], ['venue', 'Venue'], ['date', 'Schedule', 'datetime-local'], ['limit', 'Participant limit', 'number'], ['details', 'Program details', 'long']) }
  }},
  { label: 'Public Safety', modules: {
    incidents: { label: 'Incident Reports & SOS', special: true, statuses: ['Received', 'Dispatched', 'Responding', 'Resolved'], fields: fields(['severity', 'Severity', 'select', ['Critical', 'High', 'Medium', 'Low']], ['responder', 'Assigned responder'], ['notes', 'Response notes', 'long']) },
    tracking: { label: 'Tanod GPS Tracking', special: true }
  }},
  { label: 'Barangay Health Station', health: true, modules: {
    'health-overview': { label: 'Health Overview', special: true },
    patients: health('Patients', ['notes', 'Health notes', 'long']),
    consultations: health('Consultations', ['vitals', 'Vital signs'], ['complaint', 'Complaint'], ['diagnosis', 'Diagnosis'], ['treatment', 'Treatment', 'long']),
    immunization: health('Immunization', ['vaccine', 'Vaccine'], ['dose', 'Dose'], ['nextDose', 'Next dose', 'date']),
    maternal: health('Maternal Care', ['due', 'Expected delivery date', 'date'], ['risk', 'Risk level'], ['delivery', 'Delivery details', 'long']),
    planning: health('Family Planning', ['method', 'Method'], ['followup', 'Follow-up visit', 'date']),
    nutrition: health('Nutrition', ['measurements', 'Child measurements'], ['weightStatus', 'Weight-for-age status']),
    medicines: { label: 'Medicines', fields: fields(['stock', 'Stock on hand', 'number'], ['dispensed', 'Quantity dispensed', 'number'], ['low', 'Low-stock threshold', 'number'], ['expiry', 'Expiry date', 'date']) },
    referrals: { ...health('Referrals', ['facility', 'Hospital or RHU'], ['reason', 'Referral reason', 'long']), print: true },
    surveillance: health('Disease Surveillance', ['disease', 'Disease'], ['onset', 'Onset date', 'date'], ['classification', 'Classification']),
    'senior-health': health('Senior & PWD Health', ['monitoring', 'Monitoring and follow-up', 'long']),
    'health-events': { label: 'Health Events', fields: fields(['organizer', 'Organizer'], ['venue', 'Venue'], ['date', 'Schedule', 'datetime-local'], ['limit', 'Participant limit', 'number'], ['details', 'Event details', 'long']) }
  }},
  { label: 'Administration', modules: {
    reports: { label: 'Reports', special: true },
    accounts: { label: 'Users & User Types', special: true },
    audit: { label: 'Activity Logs', special: true },
    barangays: { label: 'Barangays', special: true }
  }}
];
export const modules = Object.fromEntries(groups.flatMap(group => Object.entries(group.modules).map(([key, value]) => [key, { ...value, health: Boolean(group.health) }])));

export const roleGroups = {
  'Barangay officials': ['Punong Barangay', 'Kagawad', 'SK Chairman', 'Secretary', 'Treasurer'],
  'Office staff': ['Senior Administrator', 'Staff', 'Committee', 'Kiosk'],
  'Public safety': ['Tanod', 'GPS Operator', 'CCTV Operator'],
  'Health station': ['Barangay Health Worker', 'Midwife', 'Nurse', 'Nutrition Scholar']
};
export const actions = ['view', 'create', 'edit', 'delete'];
export { sectors };

