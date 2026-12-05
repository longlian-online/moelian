import { Button, Description, FieldError, InputGroup, Label, TextField } from '@heroui/react';
import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';

export interface PasswordFieldProps {
  readonly name: string;
  readonly label: string;
  readonly placeholder: string;
  readonly autoComplete: 'current-password' | 'new-password';
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly isDisabled?: boolean;
  readonly error?: string | null;
  readonly description?: string;
  readonly toggleShowLabel: string;
  readonly toggleHideLabel: string;
}

export const PasswordField = ({
  name,
  label,
  placeholder,
  autoComplete,
  value,
  onChange,
  isDisabled = false,
  error = null,
  description,
  toggleShowLabel,
  toggleHideLabel,
}: PasswordFieldProps) => {
  const [visible, setVisible] = useState(false);

  return (
    <TextField
      fullWidth
      isDisabled={isDisabled}
      isInvalid={error !== null}
      name={name}
      value={value}
      onChange={onChange}
    >
      <Label>{label}</Label>
      <InputGroup fullWidth variant="secondary">
        <InputGroup.Input
          autoComplete={autoComplete}
          placeholder={placeholder}
          type={visible ? 'text' : 'password'}
        />
        <InputGroup.Suffix className="pe-1">
          <Button
            aria-label={visible ? toggleHideLabel : toggleShowLabel}
            isDisabled={isDisabled}
            isIconOnly
            size="sm"
            type="button"
            variant="ghost"
            onPress={() => setVisible((prev) => !prev)}
          >
            {visible ? (
              <EyeOff aria-hidden="true" className="size-4 text-muted" strokeWidth={1.75} />
            ) : (
              <Eye aria-hidden="true" className="size-4 text-muted" strokeWidth={1.75} />
            )}
          </Button>
        </InputGroup.Suffix>
      </InputGroup>
      {error !== null ? (
        <FieldError>{error}</FieldError>
      ) : description !== undefined ? (
        <Description>{description}</Description>
      ) : null}
    </TextField>
  );
};
