import { useTranslation } from 'react-i18next';
import { Segmented } from '@/ui/primitives';

export type Role = 'viewer' | 'contributor';

/** What the lead picks for one colleague: what they may do, and (for "Can edit") the stages they own. */
export function RoleStages({ role, setRole, owned, setOwned, stages }: { role: Role; setRole: (r: Role) => void; owned: string[]; setOwned: (f: (cur: string[]) => string[]) => void; stages: { id: string; title: string }[] }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="text-[13px] font-semibold text-ink-2">{t('team.dialog.roleLabel')}</div>
        <Segmented<Role>
          value={role}
          onChange={setRole}
          options={[
            { value: 'contributor', label: t('team.dialog.roleEdit') },
            { value: 'viewer', label: t('team.dialog.roleView') },
          ]}
        />
        <p className="text-[12.5px] leading-snug text-ink-3">{role === 'viewer' ? t('team.dialog.viewerHint') : t('team.dialog.contributorHint')}</p>
      </div>
      {role === 'contributor' && stages.length > 0 && (
        <fieldset className="flex flex-col gap-0.5">
          <legend className="mb-1 text-[13px] font-semibold text-ink-2">{t('team.dialog.ownsLabel')}</legend>
          <p className="mb-1 text-[12.5px] leading-snug text-ink-3">{t('team.dialog.ownsHint')}</p>
          {stages.map((s) => (
            <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-1 text-[14.5px] text-ink hover:bg-surface-2">
              <input
                type="checkbox"
                checked={owned.includes(s.id)}
                onChange={() => setOwned((cur) => (cur.includes(s.id) ? cur.filter((x) => x !== s.id) : [...cur, s.id]))}
                className="size-[18px] rounded accent-[var(--accent)]"
              />
              <span className="min-w-0 break-words">{s.title}</span>
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
