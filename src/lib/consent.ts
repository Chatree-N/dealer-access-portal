/** Single source of truth for the consent notice: rendered on step 3 and stored in consent_texts. */
export const CONSENT_VERSION = 'v1';

export type ConsentBlock = { type: 'p'; text: string } | { type: 'ul'; items: string[] };
export interface ConsentSection {
  heading: string;
  blocks: ConsentBlock[];
}

export const CONSENT_TITLE = `Consent & Privacy Notice (${CONSENT_VERSION})`;
export const CONSENT_SUBTITLE =
  'Under the Personal Data Protection Act B.E. 2562 (2019) of Thailand ("PDPA")';

export const CONSENT_SECTIONS: ConsentSection[] = [
  {
    heading: '1. Who we are',
    blocks: [
      {
        type: 'p',
        text: 'Lotus Telecom Co., Ltd. ("we") is the data controller for this form. Privacy contact: privacy@lotustelecom.example',
      },
    ],
  },
  {
    heading: '2. What we collect',
    blocks: [
      {
        type: 'ul',
        items: [
          'Your first and last name and work email address',
          'The dealer branch you selected (branch code)',
          'Your signature (drawn or typed)',
          'The date, time and version of this consent',
          'For security only: a hashed form of your IP address and your browser type',
          'Our review of your request: the decision, the reviewer, and a reason if it is rejected',
          'A log of status changes on your request (for example submitted, approved, invite sent)',
        ],
      },
      {
        type: 'p',
        text: 'We do not ask for sensitive personal data (PDPA section 26), such as health, religion or biometric data.',
      },
    ],
  },
  {
    heading: '3. Why we use it',
    blocks: [
      {
        type: 'ul',
        items: [
          'To verify that you are authorised staff of the selected dealer branch',
          'To review your request and, if approved, email you the OpenChat invitation',
          'To keep a record of your consent and of our decision',
          'To protect this service from abuse',
        ],
      },
      { type: 'p', text: 'We do not use your details for marketing and we never sell them.' },
    ],
  },
  {
    heading: '4. Legal basis',
    blocks: [
      {
        type: 'p',
        text: 'We rely on your consent (PDPA section 19), given when you tick the box and sign. Giving consent is voluntary, but without it we cannot process your request.',
      },
    ],
  },
  {
    heading: '5. Who receives it',
    blocks: [
      {
        type: 'p',
        text: 'Authorised administrators at Lotus Telecom review requests. Our email service provider delivers your one-time code and invitation. We do not send the details you enter here to LINE. When you join the OpenChat, LINE (operated by LY Corporation in Japan) handles your LINE account under its own privacy policy, so some data about you is processed outside Thailand.',
      },
    ],
  },
  {
    heading: '6. How long we keep it',
    blocks: [
      {
        type: 'ul',
        items: [
          'One-time codes and rate-limit counters: removed within 1 day after they expire',
          'Rejected requests: deleted within 90 days of the decision',
          'Approved requests: kept while you have OpenChat access and for 12 months afterwards for audit, then deleted',
        ],
      },
    ],
  },
  {
    heading: '7. Your rights',
    blocks: [
      {
        type: 'p',
        text: 'You may ask us to give you access to or a copy of your data, correct it, delete it, restrict or object to its use, or transfer it to you. You can withdraw your consent at any time; this does not affect processing done before, but we may remove your OpenChat access. Write to privacy@lotustelecom.example and we will respond within 30 days. You may also complain to the Personal Data Protection Committee (PDPC) of Thailand.',
      },
    ],
  },
  {
    heading: '8. Demo notice',
    blocks: [
      {
        type: 'p',
        text: 'This project is a fictional demonstration. The company, contact address and retention periods are invented, and this text is not legal advice. A real deployment needs review by qualified counsel and a Thai-language version.',
      },
    ],
  },
];

/** Plain-text rendering stored in consent_texts.content. */
export const CONSENT_TEXT = [
  CONSENT_TITLE,
  CONSENT_SUBTITLE,
  ...CONSENT_SECTIONS.map((s) =>
    [
      s.heading,
      ...s.blocks.map((b) => (b.type === 'p' ? b.text : b.items.map((i) => `- ${i}`).join('\n'))),
    ].join('\n')
  ),
].join('\n\n');
