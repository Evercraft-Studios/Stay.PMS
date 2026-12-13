import { type PublicLegalConfig, type PublicLegalPolicyItem } from '../shared/types.ts';

interface LegalConsentCheckboxProps {
  id: string;
  legalConfig: PublicLegalConfig | null;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

function renderInlinePolicyLink(policy: PublicLegalPolicyItem) {
  if (!policy.url) return <span>{policy.title}</span>;
  return (
    <a
      href={policy.url}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-[#1E3A2F] underline underline-offset-2 hover:text-[#162C23]"
    >
      {policy.title}
    </a>
  );
}

export function LegalConsentCheckbox({
  id,
  legalConfig,
  checked,
  onChange,
}: LegalConsentCheckboxProps) {
  if (!legalConfig || !legalConfig.consentRequired) {
    return null;
  }

  const enabledPolicies: PublicLegalPolicyItem[] = [];
  if (legalConfig.terms.enabled && legalConfig.terms.url) {
    enabledPolicies.push(legalConfig.terms);
  }
  if (legalConfig.privacy.enabled && legalConfig.privacy.url) {
    enabledPolicies.push(legalConfig.privacy);
  }

  if (enabledPolicies.length === 0) {
    return null;
  }

  return (
    <label
      htmlFor={id}
      className="flex cursor-pointer items-start gap-2.5 rounded-md border border-stone-200 bg-[#FAF9F6] px-3 py-2.5 text-xs leading-relaxed text-stone-700"
    >
      <input
        id={id}
        type="checkbox"
        required
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-stone-300 text-[#1E3A2F] focus:ring-[#1E3A2F]"
      />
      <span>
        I agree to the{' '}
        {enabledPolicies.length === 1 ? (
          renderInlinePolicyLink(enabledPolicies[0])
        ) : (
          <>
            {renderInlinePolicyLink(enabledPolicies[0])} and{' '}
            {renderInlinePolicyLink(enabledPolicies[1])}
          </>
        )}
        .
      </span>
    </label>
  );
}
