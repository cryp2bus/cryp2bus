/** Brand and legal operator for Cryp2bus (cryp2bus.com). */
export const OPERATOR_STATEMENT =
  'Cryp2bus is operated by TELEPORT FINANCIAL SERVICES s.r.o. (VASP, Czech Republic, IČO 21369909) under a white-label agreement with VS Digital Europe Ltd., a crypto-asset service provider authorised under MiCA by the Malta Financial Services Authority (LEI 984500G55775959B9C37).';

export const COMPANY = {
  brand: 'Cryp2bus',
  publisher: 'Cryp2bus',
  domain: 'cryp2bus.com',
  legalName: 'TELEPORT FINANCIAL SERVICES s.r.o.',
  license:
    'VASP (Czech Republic). White-label agreement with VS Digital Europe Ltd., a crypto-asset service provider authorised under MiCA by the Malta Financial Services Authority (LEI 984500G55775959B9C37).',
  licenseNote:
    'VASP in the Czech Republic, under a white-label agreement with VS Digital Europe Ltd., a crypto-asset service provider authorised under MiCA by the Malta Financial Services Authority (LEI 984500G55775959B9C37).',
  ico: '21369909',
  legalForm: 'Společnost s ručením omezeným (s.r.o.)',
  country: 'Czech Republic',
  address: 'Cimburkova 916/8, Žižkov, 130 00 Prague 3, Czech Republic',
  courtRegistry: 'Municipal Court in Prague',
  courtFile: 'C 400910',
  incorporated: '21 March 2024',
  email: 'b2b@cryp2bus.com',
  phone: '+48573569975',
  phoneDisplay: '+48 573 569 975',
  partnerName: 'VS Digital Europe Ltd.',
  partnerRegulator: 'Malta Financial Services Authority (MFSA)',
  partnerLei: '984500G55775959B9C37',
  dataProtectionAuthority:
    'Úřad pro ochranu osobních údajů (Office for Personal Data Protection), Pplk. Sochora 27, 170 00 Prague 7, Czech Republic, www.uoou.gov.cz',
};

/** Short risk warning shown near CTAs, in the footer and on the application form. */
export const RISK_WARNING =
  'Crypto-assets are highly volatile and you can lose some or all of the value you hold or transfer. Crypto-assets are not covered by deposit guarantee or investor compensation schemes. Services are for businesses only and are provided only after KYB checks and a signed agreement.';

export function companyFooterLine() {
  return `${COMPANY.legalName} · IČO ${COMPANY.ico} · ${COMPANY.address}`;
}

export function mailtoHref() {
  return `mailto:${COMPANY.email}`;
}

export function telHref() {
  return `tel:${COMPANY.phone.replace(/\s+/g, '')}`;
}
