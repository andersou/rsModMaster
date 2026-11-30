import { Icon } from './Icon';

export function InfoButton(props: { text: string }) {
  return (
    <span class="info-button">
      <button class="btn ghost square small" type="button" aria-label={props.text} onClick={(e) => e.currentTarget.focus()}>
        <Icon name="info" />
      </button>
      <span class="info-tooltip" aria-hidden="true">{props.text}</span>
    </span>
  );
}
