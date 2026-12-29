import { useId, useRef, useState, type FormEvent } from 'react';
import type { AIProvider, AIProviderInput } from '../../services/ai-providers-api';
import { AccessibleDialog } from '../ui/AccessibleDialog';

interface ProviderFormProps {
  provider: AIProvider | null;
  onSave: (input: AIProviderInput) => Promise<void>;
  onClose: () => void;
}

const fieldClass = 'block w-full rounded-lg border border-app-input-border bg-app-input-bg px-3 py-2 text-app-text';
const modelFields = [
  ['defaultModel', 'Default model'],
  ['lightModel', 'Light model'],
  ['mediumModel', 'Medium model'],
  ['heavyModel', 'Heavy model'],
] as const;

export function ProviderForm({ provider, onSave, onClose }: ProviderFormProps) {
  const id = useId();
  const nameRef = useRef<HTMLInputElement>(null);
  const [type, setType] = useState<AIProvider['type']>(provider?.type ?? 'cli');
  const [models, setModels] = useState((provider?.models ?? []).join(', '));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const modelOptions = models.split(',').map(model => model.trim()).filter(Boolean);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const text = (name: string) => String(fields.get(name) ?? '').trim();
    const name = text('name');
    if (!name) {
      setError('Enter a provider name.');
      nameRef.current?.focus();
      return;
    }

    const apiKey = String(fields.get('apiKey') ?? '');
    const input: AIProviderInput = {
      name,
      type,
      models: [...new Set(modelOptions)],
      defaultModel: text('defaultModel') || null,
      lightModel: text('lightModel') || null,
      mediumModel: text('mediumModel') || null,
      heavyModel: text('heavyModel') || null,
      timeout: Number(text('timeout')),
      enabled: fields.has('enabled'),
    };
    if (type === 'cli') {
      input.command = text('command');
      const args = String(fields.get('args') ?? '');
      input.args = args === provider?.args?.join('\n')
        ? provider.args
        : args.split(/\r?\n/).filter(arg => arg.trim());
    } else {
      input.endpoint = text('endpoint');
      if (apiKey.trim()) input.apiKey = apiKey;
    }

    setSaving(true);
    setError('');
    await onSave(input).catch((err: Error) => setError(err.message));
    setSaving(false);
  }

  return (
    <AccessibleDialog open labelledBy={`${id}-title`} initialFocusRef={nameRef} canClose={!saving} onClose={onClose}>
      <form
        onSubmit={handleSubmit}
        className="max-h-full w-full max-w-xl overflow-y-auto rounded-xl border border-app-border bg-app-card p-5 text-app-text shadow-xl"
      >
        <h2 id={`${id}-title`} className="mb-4 text-xl font-semibold">{provider ? 'Edit Provider' : 'Add Provider'}</h2>
        <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-name`}>Name</label>
            <input id={`${id}-name`} name="name" ref={nameRef} defaultValue={provider?.name} required className={fieldClass} />
          </div>
          <div>
            <label htmlFor={`${id}-type`}>Type</label>
            <select id={`${id}-type`} value={type} onChange={event => setType(event.target.value as AIProvider['type'])} className={fieldClass}>
              <option value="cli">Command line (CLI)</option>
              <option value="api">HTTP API</option>
            </select>
          </div>
          <div hidden={type !== 'cli'}>
            <label htmlFor={`${id}-command`}>Command</label>
            <input id={`${id}-command`} name="command" defaultValue={provider?.command ?? ''} required={type === 'cli'} className={fieldClass} />
          </div>
          <div hidden={type !== 'cli'}>
            <label htmlFor={`${id}-args`}>Arguments (one per line)</label>
            <textarea id={`${id}-args`} name="args" defaultValue={provider?.args?.join('\n')} rows={2} className={fieldClass} />
          </div>
          <div hidden={type !== 'api'}>
            <label htmlFor={`${id}-endpoint`}>Endpoint</label>
            <input
              id={`${id}-endpoint`} name="endpoint" type="url" placeholder="http://localhost:1234/v1"
              defaultValue={provider?.endpoint ?? ''} required={type === 'api'} disabled={type !== 'api'} className={fieldClass}
            />
          </div>
          <div hidden={type !== 'api'}>
            <label htmlFor={`${id}-apiKey`}>API key</label>
            <input
              id={`${id}-apiKey`} name="apiKey" type="password" autoComplete="new-password"
              placeholder={provider?.hasApiKey ? 'Leave blank to keep the saved key' : undefined} className={fieldClass}
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor={`${id}-models`}>Available models (comma-separated)</label>
            <textarea id={`${id}-models`} value={models} onChange={event => setModels(event.target.value)} rows={2} className={fieldClass} />
            <datalist id={`${id}-model-options`}>
              {[...new Set(modelOptions)].map(model => <option key={model} value={model} />)}
            </datalist>
          </div>
          {modelFields.map(([name, label]) => (
            <div key={name}>
              <label htmlFor={`${id}-${name}`}>{label}</label>
              <input id={`${id}-${name}`} name={name} list={`${id}-model-options`} defaultValue={provider?.[name] ?? ''} className={fieldClass} />
            </div>
          ))}
          <div>
            <label htmlFor={`${id}-timeout`}>Timeout (ms)</label>
            <input
              id={`${id}-timeout`} name="timeout" type="number" min={1} step={1}
              defaultValue={provider?.timeout ?? 300000} required className={fieldClass}
            />
          </div>
          <div className="flex items-center gap-2">
            <input id={`${id}-enabled`} name="enabled" type="checkbox" defaultChecked={provider?.enabled !== false} />
            <label htmlFor={`${id}-enabled`}>Enabled</label>
          </div>
        </fieldset>
        {error && <p role="alert" className="mt-4 text-app-error-text">{error}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={saving} className="rounded-lg border border-app-border px-4 py-2 hover:bg-app-hover">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-lg bg-app-accent px-4 py-2 text-white hover:bg-app-accent-hover disabled:opacity-50">
            {saving ? 'Saving…' : 'Save Provider'}
          </button>
        </div>
      </form>
    </AccessibleDialog>
  );
}
