import { COMPANY, OPERATOR_STATEMENT } from './company.js';

export const ABOUT_PAGE = {
  title: 'Built for Businesses That Need Crypto Infrastructure',
  subtitle: 'Not another retail trading app.',
  description: OPERATOR_STATEMENT,
  problemTitle: 'The problem we solve',
  problem: [
    'Traditional crypto platforms are primarily designed around retail traders or institutional investors. Businesses often face a different problem: they need to acquire digital assets or execute legitimate commercial settlements while navigating banking, compliance and operational complexity.',
    'Cryp2bus is built around corporate workflows: buying and selling crypto for a company, settling supplier invoices and larger OTC trades, with KYB and compliance checks before any transaction.',
  ],
  licensingTitle: 'Company & licensing',
  licensingIntro: OPERATOR_STATEMENT,
  sections: [
    {
      title: 'Our Mission',
      body: 'Build a dedicated B2B transaction layer designed around corporate workflows — not retail trading.',
    },
    {
      title: 'Our Infrastructure',
      body: 'Services are provided by the operator under a white-label agreement with a MiCA-authorised crypto-asset service provider, as described above.',
    },
    {
      title: 'Our Approach to Compliance',
      body: 'KYB, identity checks of directors and beneficial owners, and sanctions screening before any transaction.',
    },
    {
      title: 'Who we serve',
      body: 'Companies registered in the EU/EEA, subject to regulatory requirements and the outcome of our checks.',
    },
    {
      title: 'Contact',
      body: `Email ${COMPANY.email} or call ${COMPANY.phoneDisplay}. You can also use the request form on this website.`,
    },
  ],
  leadershipTitle: '',
  leadership: '',
};
