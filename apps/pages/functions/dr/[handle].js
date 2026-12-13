// /dr/<handle>: a dentist's public portfolio page. A chat app's fetch gets a card made from what the page itself shows to anyone (see ../../lib/chatPreview.js); a person's browser gets the static page as before.
import { routes, servePreview } from '../../lib/chatPreview.js';

export const onRequest = (context) => servePreview(context, { kind: 'portfolio', path: routes.portfolio(String(context.params.handle)) });
