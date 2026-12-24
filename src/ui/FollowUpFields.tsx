import { questionScopes } from './QuestionUnderstanding';

export function FollowUpScopes({ options, value, onChange }: {
  options?: string[];
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return <details className="follow-up-scopes">
    <summary>追问范围 · {value.length ? value.join('、') : '整题（可多选）'}</summary>
    <div className="row wrap" role="group" aria-label="追问范围">
      {questionScopes(options).map(scope => <button type="button" key={scope}
        className={value.includes(scope) ? 'on' : ''}
        aria-pressed={value.includes(scope)}
        onClick={() => onChange(value.includes(scope) ? value.filter(x => x !== scope) : [...value, scope])}>
        {scope}
      </button>)}
    </div>
  </details>;
}
