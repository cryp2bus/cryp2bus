import { COMPANY, OPERATOR_STATEMENT, RISK_WARNING } from './company.js';

const OPERATOR = `${OPERATOR_STATEMENT} Registered address: ${COMPANY.address}. Registered with the ${COMPANY.courtRegistry}.`;
const UPDATED = '30 November 2026';
const P = '\n\n';

export const LEGAL_SLUGS = [
  'imprint',
  'terms',
  'privacy',
  'aml',
  'kyc',
  'risk',
  'cookies',
  'restricted',
  'complaints',
];

export const LEGAL_DOCS = {
  imprint: {
    title: 'Legal Notice',
    updated: UPDATED,
    description: `Legal notice (imprint) for ${COMPANY.domain}. ${OPERATOR_STATEMENT}`,
    sections: [
      {
        title: 'Operator of this website',
        text: [
          `${COMPANY.legalName}`,
          `Legal form: ${COMPANY.legalForm}`,
          `Registration number (IČO): ${COMPANY.ico}`,
          `Registered address: ${COMPANY.address}`,
          `Commercial register: ${COMPANY.courtRegistry}, file no. ${COMPANY.courtFile} (registered ${COMPANY.incorporated})`,
          'Trade licence (Czech Trade Licensing Register) covering, among other things, the provision of services related to virtual assets.',
        ].join(P),
      },
      {
        title: 'Contact',
        text: `Email: ${COMPANY.email}${P}Phone: ${COMPANY.phoneDisplay}${P}Or use the application form on this website.`,
      },
      {
        title: 'Regulatory status',
        text: OPERATOR_STATEMENT,
      },
      {
        title: 'Brand',
        text: `Cryp2bus is a brand used by ${COMPANY.legalName} for the website ${COMPANY.domain}.`,
      },
      {
        title: 'Data protection',
        text: `See our Privacy Notice. The competent data protection authority for ${COMPANY.legalName} is the ${COMPANY.dataProtectionAuthority}.`,
      },
      {
        title: 'Risk warning',
        text: RISK_WARNING,
      },
    ],
  },
  terms: {
    title: 'Terms of Use',
    updated: UPDATED,
    description: `Terms of use for the Cryp2bus website. ${OPERATOR_STATEMENT}`,
    sections: [
      {
        title: '1. Scope',
        text: `These Terms of Use apply to the website ${COMPANY.domain} (the “Site”), operated by ${COMPANY.legalName}. ${OPERATOR_STATEMENT} By using the Site you accept these Terms. Crypto-asset services themselves are provided only under a separate written client agreement after onboarding.`,
      },
      {
        title: '2. Operator',
        text: OPERATOR,
      },
      {
        title: '3. Businesses only',
        text: 'The Site and our services are intended for companies and other legal entities, and for individuals acting on their behalf. They are not intended for consumers.',
      },
      {
        title: '4. No offer, no advice',
        text: 'Information on the Site is general information about our services. It is not an offer, an invitation to buy or sell crypto-assets, or investment, legal or tax advice. Market prices and calculators on the Site are for illustration only and are not quotes. A price is binding only when confirmed in a quote under a client agreement.',
      },
      {
        title: '5. Applications',
        text: 'By submitting an application you confirm that you act on behalf of the company named and that the information is accurate. Submitting an application does not open an account or oblige either party to enter into a contract. We may decline any application, in particular if KYB or AML checks cannot be completed or if the company is in a restricted country.',
      },
      {
        title: '6. Availability',
        text: 'Services are not available in every country. See Restricted Countries. Nothing on the Site is directed at persons in a country where providing such information or services would be unlawful.',
      },
      {
        title: '7. Risks',
        text: `${RISK_WARNING} See our Risk Disclosure.`,
      },
      {
        title: '8. Intellectual property',
        text: `Content, trademarks and logos on the Site belong to ${COMPANY.legalName} or its licensors and may not be used without prior written permission.`,
      },
      {
        title: '9. Liability',
        text: `We take care to keep the Site accurate but do not guarantee that it is complete, current or always available. To the extent permitted by law, ${COMPANY.legalName} is not liable for indirect or consequential loss arising from use of the Site. Nothing in these Terms limits liability that cannot be limited by law.`,
      },
      {
        title: '10. Law and changes',
        text: 'These Terms are governed by the laws of the Czech Republic. We may update them; the version on this page applies from its date.',
      },
      {
        title: '11. Contact',
        text: `${COMPANY.email} · ${COMPANY.phoneDisplay} · ${COMPANY.legalName}, ${COMPANY.address}.`,
      },
    ],
  },
  privacy: {
    title: 'Privacy Notice',
    updated: UPDATED,
    description: `How ${COMPANY.legalName} processes personal data on ${COMPANY.domain}: application form, cookies and Meta Pixel.`,
    sections: [
      {
        title: '1. Controller',
        text: `The controller of personal data processed through ${COMPANY.domain} is ${COMPANY.legalName}, IČO ${COMPANY.ico}, ${COMPANY.address} (“we”). Privacy contact: ${COMPANY.email}. ${OPERATOR_STATEMENT}`,
      },
      {
        title: '2. What this notice covers',
        text: 'This notice covers visits to this website, the application and contact forms, and our email correspondence with you before any client relationship. If your company becomes a client, you will receive further information on processing for onboarding (KYB/KYC) and the client relationship.',
      },
      {
        title: '3. Data we process',
        text: [
          'Application and contact forms: company name, country of registration, your name, work email, phone number (optional), the service you are interested in, expected monthly volume (optional), your message, your choice on product updates, the page you used, campaign parameters from the link you followed (utm_source, utm_medium, utm_campaign, utm_content, utm_term) and the time of submission. Advertising click identifiers (fbclid, gclid) are recorded only if you accepted cookies.',
          'Website visits: our hosting provider processes technical data such as IP address, browser, requested page and time to deliver the site and keep it secure.',
          'Market prices: to show public reference prices, your browser requests data from Binance and CoinGecko, which receive your IP address and browser information.',
          'Cookies and similar technologies: your cookie choice, the campaign parameters (UTM) of the link you followed and the referring site (host only) for the current visit, and, only with your consent, Meta Pixel data and advertising click identifiers. See the Cookie Policy.',
        ].join(P),
      },
      {
        title: '4. Purposes and legal bases',
        text: [
          'Handling your application or enquiry and checking whether we can work with your company: steps taken at your request before entering into a contract (Art. 6(1)(b) GDPR) and our legitimate interest in communicating with business contacts (Art. 6(1)(f) GDPR).',
          'Initial eligibility and sanctions checks where required by anti-money-laundering law: legal obligation (Art. 6(1)(c) GDPR).',
          'Measuring our advertising with Meta Pixel and recording click identifiers: your consent (Art. 6(1)(a) GDPR and the national rules implementing the ePrivacy Directive). You can withdraw consent at any time via “Cookie settings”.',
          'Product updates by email: your consent (Art. 6(1)(a) GDPR), which you can withdraw at any time.',
          'Operating and securing the website, showing market prices, keeping records and defending legal claims: our legitimate interests (Art. 6(1)(f) GDPR).',
        ].join(P),
      },
      {
        title: '5. Do you have to provide data?',
        text: 'Fields marked as required are needed to handle your application. Without them we cannot respond. Optional fields are voluntary. We do not make decisions about you based solely on automated processing.',
      },
      {
        title: '6. Recipients',
        text: [
          `${COMPANY.partnerName} (Malta), our white-label partner, if your application proceeds towards onboarding and the partner needs the information to provide crypto-asset services.`,
          'Service providers acting on our behalf: website hosting (GitHub, Inc.), storage of form submissions (Supabase, database hosted in the EU, Frankfurt), and email services. They process data only on our instructions.',
          'Meta Platforms Ireland Limited, only if you accept cookies. For the collection and transmission of data through the pixel, we and Meta may act as joint controllers; Meta’s further processing is described in Meta’s privacy policy.',
          'Binance and CoinGecko receive technical data when your browser loads market prices.',
          'Public authorities, courts and advisers where we are required or entitled to disclose data by law.',
          'We do not sell personal data.',
        ].join(P),
      },
      {
        title: '7. Transfers outside the EEA',
        text: 'Some providers (for example Supabase, GitHub and Meta) may process or access data from the United States or other countries outside the EEA. Where this happens we rely on an adequacy decision, such as the EU–U.S. Data Privacy Framework for certified providers, or on the European Commission’s standard contractual clauses.',
      },
      {
        title: '8. How long we keep data',
        text: [
          'Applications and enquiries that do not lead to a client relationship: up to 24 months after our last contact, then deleted.',
          'If your company becomes a client: for the period required by anti-money-laundering and accounting law, as described in the client documentation.',
          'Product update consent: until you withdraw it. Cookie choice: until you clear it or change it. Meta Pixel cookies: see the Cookie Policy.',
        ].join(P),
      },
      {
        title: '9. Your rights',
        text: `You have the right to access your data, to have it corrected or erased, to restrict processing, to data portability, and to object to processing based on legitimate interests, including at any time to direct marketing. Where processing is based on consent, you can withdraw it at any time without affecting earlier processing. To exercise your rights, email ${COMPANY.email}. You also have the right to lodge a complaint with a supervisory authority, in the Czech Republic the ${COMPANY.dataProtectionAuthority}, or with the authority in your country.`,
      },
      {
        title: '10. Security',
        text: 'We use technical and organisational measures appropriate to the risk, including encrypted connections (HTTPS) to this website and restricted access to form submissions.',
      },
      {
        title: '11. Changes',
        text: 'We may update this notice. The current version is always on this page with its date.',
      },
    ],
  },
  aml: {
    title: 'AML Policy',
    updated: '24 August 2026',
    description: `AML policy for Cryp2bus. ${OPERATOR_STATEMENT}`,
    sections: [
      {
        title: '1. Overview',
        text: `${OPERATOR_STATEMENT} Cryp2bus applies anti-money-laundering (AML) controls consistent with a B2B crypto settlement model. Clients are expected to use the platform only for legitimate corporate purposes.`,
      },
      {
        title: '2. Customer due diligence',
        text: 'Corporate clients complete KYB. Directors and ultimate beneficial owners complete identity checks. Enhanced due diligence may apply based on risk.',
      },
      {
        title: '3. Screening',
        text: 'Parties, transactions, and wallets may be screened against applicable sanctions and watchlists before settlement.',
      },
      {
        title: '4. Monitoring',
        text: 'Transaction patterns may be monitored. Suspicious activity may be escalated, delayed, or declined.',
      },
      {
        title: '5. Prohibited use',
        text: 'Cryp2bus does not facilitate circumventing banking AML/KYC checks, sanctions, currency controls, or exchange restrictions.',
      },
    ],
  },
  kyc: {
    title: 'KYC / KYB Policy',
    updated: '24 August 2026',
    description: 'KYC and KYB policy for Cryp2bus corporate clients.',
    sections: [
      {
        title: '1. KYB for companies',
        text: 'Every corporate client completes Know-Your-Business verification before transactions are enabled.',
      },
      {
        title: '2. KYC for individuals',
        text: 'Directors and UBOs undergo identity verification as required by risk and regulation.',
      },
      {
        title: '3. Documents',
        text: 'Typical documents may include company registration extracts, ownership charts, proof of address, and government-issued ID for relevant individuals. Exact requirements depend on jurisdiction and risk profile.',
      },
      {
        title: '4. Ongoing review',
        text: 'Cryp2bus may request updated information and may suspend access if verification cannot be completed.',
      },
    ],
  },
  risk: {
    title: 'Risk Disclosure',
    updated: UPDATED,
    description: 'Key risks of crypto-assets and crypto-asset services for businesses.',
    sections: [
      {
        title: '1. Summary',
        text: RISK_WARNING,
      },
      {
        title: '2. Price volatility',
        text: 'Crypto-asset prices can rise or fall sharply within minutes. Your company can lose some or all of the value it holds, buys or transfers, including between a quote and settlement.',
      },
      {
        title: '3. No protection schemes',
        text: 'Crypto-assets are not bank deposits or financial instruments. They are not covered by deposit guarantee schemes or investor compensation schemes.',
      },
      {
        title: '4. Stablecoins',
        text: 'Stablecoins aim to keep a stable value against a currency but can lose that link. Their value depends on the issuer and its reserves.',
      },
      {
        title: '5. Irreversible transfers',
        text: 'Blockchain transfers usually cannot be reversed. A transfer to a wrong address or network may be lost permanently.',
      },
      {
        title: '6. Liquidity and operational risk',
        text: 'Markets can become illiquid. Transactions are executed manually by our operations team, so execution is not instant and the market price can move before a transaction is completed. Network congestion, technical failures, cyber attacks, banking delays and compliance reviews can delay or prevent a transaction.',
      },
      {
        title: '7. Legal and regulatory risk',
        text: 'Rules for crypto-assets differ between countries and change over time. Changes may restrict or end the availability of services in your country. Tax treatment depends on your jurisdiction.',
      },
      {
        title: '8. Prices on this website',
        text: 'Market prices and calculators on this website come from public third-party data and are for illustration only. They are not quotes or offers. Your price, fees and costs are confirmed only in a quote under a client agreement.',
      },
      {
        title: '9. No advice',
        text: 'We do not provide investment, legal or tax advice. Your company should decide whether crypto-assets are suitable for it and seek independent advice where needed.',
      },
    ],
  },
  cookies: {
    title: 'Cookie Policy',
    updated: UPDATED,
    description: 'Cookies and similar technologies on cryp2bus.com, the consent banner and Meta Pixel.',
    sections: [
      {
        title: '1. What this policy covers',
        text: 'Cookies are small files stored on your device. Similar technologies, such as browser localStorage and sessionStorage, work in a similar way. This policy explains which ones this website uses and how you control them.',
      },
      {
        title: '2. Strictly necessary (always on)',
        text: 'cryptobus_cookie_consent (localStorage): remembers whether you accepted or rejected cookies, so the banner is not shown on every page. Kept until you clear your browser data or change your choice.',
      },
      {
        title: '3. Campaign data (kept for the current visit)',
        text: 'cryptobus_utm (sessionStorage): keeps the campaign parameters of the link you arrived from for the rest of your visit, so we can see which campaign an application came from. It also keeps the referring site (host only, if another website linked to us). Deleted when you close the browser tab. This does not depend on your cookie choice; advertising click identifiers (fbclid, gclid) are kept on your device only if you accepted cookies. No cookies are set for this and visits are not linked across tabs or sites.',
      },
      {
        title: '4. Advertising measurement (only with consent)',
        text: 'Meta Pixel (Meta Platforms Ireland Limited) is loaded only after you click “Accept all”. It sends page views and, after a successful application, a Lead event to Meta, together with technical data such as IP address, browser and page URL. It sets the first-party cookies _fbp (90 days) and, if you arrived from a Meta ad, _fbc (90 days). Meta may also use its own cookies on its domains. If you reject, the pixel is not loaded and nothing is sent to Meta.',
      },
      {
        title: '5. No other trackers',
        text: 'We do not use Google Analytics or other analytics or advertising tools. Fonts are hosted on our own site. Public market prices are loaded from Binance and CoinGecko; these requests do not use cookies on our site but the providers receive your IP address.',
      },
      {
        title: '6. Your choice',
        text: '“Reject all” and “Accept all” are equally available on the banner. You can change or withdraw your choice at any time via “Cookie settings” in the footer. If you withdraw consent, we delete the _fbp and _fbc cookies and reload the page so the pixel is no longer active. You can also block or delete cookies in your browser settings.',
      },
      {
        title: '7. More information',
        text: 'See our Privacy Notice for the controller, legal bases, recipients and your rights.',
      },
    ],
  },
  restricted: {
    title: 'Restricted Countries',
    updated: '2 December 2026',
    description: 'Who we cannot onboard and where Cryp2bus services are not available.',
    sections: [
      {
        title: '1. Who can apply',
        text: 'We review applications from companies worldwide, subject to KYB and AML checks. Availability in a specific country depends on those checks, on the regulatory requirements that apply there, and on the outcome of our reviews. We may decline any application.',
      },
      {
        title: '2. Who we do not onboard',
        text: 'We do not onboard persons subject to international sanctions, or companies whose registered office or place of business is in a comprehensively sanctioned jurisdiction, as identified on applicable EU, United Nations and OFAC sanctions lists. This includes, for example, North Korea, Iran, Syria, Cuba, and Russia-occupied regions of Ukraine. We also do not take on customers from countries identified by the Financial Action Task Force (FATF) as subject to a call for action. We may decline any application, in particular if KYB or AML checks cannot be completed.',
      },
      {
        title: '3. Changes',
        text: 'This list may change when laws, sanctions or our risk assessment change.',
      },
      {
        title: '4. Questions',
        text: 'If you are unsure whether your company can be onboarded, submit an application or email us and we will tell you.',
      },
    ],
  },
  complaints: {
    title: 'Complaints',
    updated: UPDATED,
    description: 'How to make a complaint to Cryp2bus.',
    sections: [
      {
        title: '1. How to complain',
        text: `Email ${COMPANY.email} with the subject “Complaint”, or write to ${COMPANY.legalName}, ${COMPANY.address}. Making a complaint is free of charge.`,
      },
      {
        title: '2. What to include',
        text: 'Your company name, your contact details, a clear description of the issue, relevant dates and any reference numbers or documents.',
      },
      {
        title: '3. How we handle it',
        text: 'We acknowledge your complaint, investigate it fairly and reply in writing. Where a complaint concerns crypto-asset services provided under our white-label agreement, it is handled under the complaints procedure that applies to those services, and we will tell you which procedure applies.',
      },
      {
        title: '4. Escalation',
        text: 'If you are not satisfied with our answer, you may contact the competent authority in the Czech Republic or in your country. Complaints about personal data can be made to the data protection authority described in our Privacy Notice.',
      },
    ],
  },
};
