import { sql } from 'drizzle-orm';
import { DENTIST_SEARCH_LIMIT, type DentistMatch } from '@casecapture/shared';
import type { Db } from '../db/client.js';
import { likeCi, likePattern } from '../db/sql.js';

/**
 * The colleague search behind the "Specialist" field of a treatment stage.
 *
 * Who can be found: an ACTIVE account with the plain dentist role (`role = 'user'`: every console role is staff, never listed), who is not the
 * caller, whose name contains the typed text, and who has NOT switched "Colleagues can find me by name" off (a `user_prefs` row `findable` with the
 * value `false`; no row = findable). What is shown: the id, the name, the specialty code and the governorate code, nothing else (the SELECT lists
 * exactly these four columns, so a phone number or an e-mail address cannot slip into an answer).
 *
 * ONE database call. Best matches first: the name starts with the text, then a word of the name starts with it, then it appears inside a word.
 */

interface Row {
  id: string;
  name: string;
  specialty: string | null;
  governorate: string | null;
}

export async function searchDentists(db: Db, callerId: string, text: string): Promise<DentistMatch[]> {
  // `contains` is `%text%` with the LIKE wildcards of the text escaped; cutting the first `%` gives "starts with", and a space in front "a word starts with".
  const contains = likePattern(text);
  const prefix = contains.slice(1);
  const wordStart = `% ${prefix}`;
  const name = sql`u.name`;
  const rows = (await db.all(sql`
    select u.id as id, u.name as name, u.main_specialty as specialty, u.governorate as governorate
    from users u
    where u.role = 'user' and u.status = 'active' and u.id <> ${callerId}
      and ${likeCi(name, contains)}
      and not exists (select 1 from user_prefs p where p.user_id = u.id and p.key = 'findable' and p.value = 'false')
    order by
      case when ${likeCi(name, prefix)} then 0 when ${likeCi(name, wordStart)} then 1 else 2 end,
      length(u.name), lower(u.name), u.id
    limit ${DENTIST_SEARCH_LIMIT}`)) as unknown as Row[];
  return rows.map((r) => ({ id: r.id, name: r.name, specialty: r.specialty || null, governorate: r.governorate || null }));
}
