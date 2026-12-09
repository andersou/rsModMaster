import { createEffect, createSignal, createUniqueId, For, Show } from 'solid-js';
import { Icon } from './Icon';
import { InfoButton } from './InfoButton';

export function EditableSelect(props: {
  label: string;
  optionsLabel: string;
  options: readonly string[];
  value: string;
  onChange: (value: string) => void;
  class?: string;
  hint?: string;
  invalid?: boolean;
  inputmode?: 'numeric';
  placeholder?: string;
}) {
  const id = createUniqueId();
  const listId = `${id}-options`;
  // null fecha a lista; -1 mantém a lista aberta sem destacar uma opção.
  const [active, setActive] = createSignal<number | null>(null);
  let input!: HTMLInputElement;
  let list: HTMLDivElement | undefined;
  createEffect(() => {
    const index = active();
    if (index !== null && index >= 0) list?.children[index]?.scrollIntoView({ block: 'nearest' });
  });

  const choose = (value: string) => {
    props.onChange(value);
    setActive(null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const index = active();
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        if (!props.options.length) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const last = props.options.length - 1;
        const previous = index ?? props.options.indexOf(props.value);
        const next = previous < 0 ? (step > 0 ? 0 : last) : previous + (index === null ? 0 : step);
        setActive(Math.max(0, Math.min(next, last)));
        break;
      }
      case 'Enter':
        if (index === null) return;
        if (index >= 0) choose(props.options[index]);
        else setActive(null);
        break;
      case 'Escape':
        if (index === null) return;
        setActive(null);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div class={props.class ? `field editable-select ${props.class}` : 'field editable-select'}>
      <div class="label-row">
        <label for={id} class="label">{props.label}</label>
        <Show when={props.hint}>{(hint) => <InfoButton text={hint()} />}</Show>
      </div>
      <div class="input" classList={{ invalid: props.invalid }}>
        <input
          id={id}
          ref={input}
          role="combobox"
          inputmode={props.inputmode}
          placeholder={props.placeholder}
          aria-description={props.hint}
          spellcheck={false}
          autocomplete="off"
          aria-expanded={active() !== null}
          aria-controls={active() === null ? undefined : listId}
          aria-activedescendant={(active() ?? -1) >= 0 ? `${listId}-${active()}` : undefined}
          aria-invalid={props.invalid}
          value={props.value}
          onInput={(event) => choose(event.currentTarget.value)}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
        />
        <button
          class="reveal"
          type="button"
          tabIndex={-1}
          aria-label={props.optionsLabel}
          disabled={!props.options.length}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            input.focus();
            setActive(active() === null ? props.options.indexOf(props.value) : null);
          }}
        >
          <Icon name="chevron-down" />
        </button>
      </div>
      <Show when={active() !== null}>
        <div class="menu editable-options" ref={list} id={listId} role="listbox" aria-label={props.optionsLabel}>
          <For each={props.options}>
            {(option, i) => (
              <div
                id={`${listId}-${i()}`}
                role="option"
                aria-selected={active() === i()}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
              >{option}</div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
