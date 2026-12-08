import { Field } from '@/components/shell/page.js';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select.js';
import { m } from '@/paraglide/messages.js';

/**
 * Person picker shown when the house has more than one resident.
 *
 * Preconditions: `people` is the list for the open house.
 * Postconditions: choosing a value calls `onChange` with that resident id.
 * Data contract: the control is hidden when there is at most one person.
 *
 * @param props - Residents, active id, change handler and a stable field id.
 * @returns The field, or null.
 */
export function ResidentPicker(props: {
  readonly people: readonly { readonly id: string; readonly displayName: string }[];
  readonly value: string | null;
  readonly onChange: (residentId: string) => void;
  readonly fieldId: string;
}) {
  if (props.people.length <= 1) {
    return null;
  }
  return (
    <Field label={m.personalePick()} htmlFor={props.fieldId}>
      <Select value={props.value ?? ''} onValueChange={props.onChange}>
        <SelectTrigger id={props.fieldId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {props.people.map((person) => (
            <SelectItem key={person.id} value={person.id}>
              {person.displayName}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}
