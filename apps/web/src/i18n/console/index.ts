import { common } from './common';
import { overview, userActions, userDetail, users } from './users';
import { packs, plans, requests, subs } from './billing';
import { content } from './content';
import { settings } from './settings';
import { invites } from './invites';
import { wallet } from './wallet';
import { support } from './support';
import { audit, invite, mfa, perm, team } from './team';
import { insights } from './insights';
import { messaging } from './messaging';
import { finance } from './finance';
import { marketing } from './marketing';
import { usage } from './usage';
import { payAuto } from './payAuto';
import { issues } from './issues';
import { portfoliosConsole } from '@/features/portfolio/consoleI18n';

/** Everything under `console.*` (the Owner Console), one English and one Arabic tree with identical keys. */
export const consoleEn = {
  ...common.en,
  overview: overview.en,
  users: users.en,
  userDetail: userDetail.en,
  userActions: userActions.en,
  requests: requests.en,
  subs: subs.en,
  plans: plans.en,
  packs: packs.en,
  settings: settings.en,
  invites: invites.en,
  wallet: wallet.en,
  content: content.en,
  team: team.en,
  perm: perm.en,
  invite: invite.en,
  mfa: mfa.en,
  audit: audit.en,
  support: support.en,
  insights: insights.en,
  messaging: messaging.en,
  finance: finance.en,
  marketing: marketing.en,
  usage: usage.en,
  payAuto: payAuto.en,
  issues: issues.en,
  portfolios: portfoliosConsole.en,
};

export const consoleAr = {
  ...common.ar,
  overview: overview.ar,
  users: users.ar,
  userDetail: userDetail.ar,
  userActions: userActions.ar,
  requests: requests.ar,
  subs: subs.ar,
  plans: plans.ar,
  packs: packs.ar,
  settings: settings.ar,
  invites: invites.ar,
  wallet: wallet.ar,
  content: content.ar,
  team: team.ar,
  perm: perm.ar,
  invite: invite.ar,
  mfa: mfa.ar,
  audit: audit.ar,
  support: support.ar,
  insights: insights.ar,
  messaging: messaging.ar,
  finance: finance.ar,
  marketing: marketing.ar,
  usage: usage.ar,
  payAuto: payAuto.ar,
  issues: issues.ar,
  portfolios: portfoliosConsole.ar,
};
