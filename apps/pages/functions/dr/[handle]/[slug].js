// /dr/<handle>/<name>: a Pro dentist's shared case link with a readable address. Same card as /s/<id> (see ../../../lib/chatPreview.js).
import { routes, servePreview } from '../../../lib/chatPreview.js';

export const onRequest = (context) => servePreview(context, { kind: 'share', path: routes.shareByName(String(context.params.handle), String(context.params.slug)) });
