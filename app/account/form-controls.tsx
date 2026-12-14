"use client";

import { Button } from "@astryxdesign/core/Button";
import { FormLayout } from "@astryxdesign/core/FormLayout";
import { NumberInput } from "@astryxdesign/core/NumberInput";
import { Selector } from "@astryxdesign/core/Selector";
import { TextInput, type TextInputProps } from "@astryxdesign/core/TextInput";
import { useState, type InputHTMLAttributes } from "react";
import { useFormStatus } from "react-dom";

type AccountFieldProps = Pick<
  TextInputProps,
  "label" | "type" | "autoComplete" | "inputMode" | "description" | "placeholder" | "isOptional"
> &
  Pick<InputHTMLAttributes<HTMLInputElement>, "minLength" | "maxLength" | "pattern"> & {
    name: string;
    initial?: string;
  };

// Astryx exposes required state to screen readers and forwards native
// constraints to the input for browser validation before server actions.
const requiredInput = { required: true };

function AccountField({ name, initial = "", isOptional, ...props }: AccountFieldProps) {
  const [value, setValue] = useState(initial);
  const attributes = { ...props, required: !isOptional };

  return (
    <TextInput
      {...attributes}
      htmlName={name}
      isOptional={isOptional}
      size="lg"
      value={value}
      onChange={setValue}
    />
  );
}

export function Credentials({ signin }: { signin: boolean }) {
  return (
    <FormLayout defaultOptionality="required">
      <AccountField name="email" label="Email" type="email" autoComplete="email" maxLength={254} />
      <AccountField
        name="password"
        label="Password"
        type="password"
        autoComplete={signin ? "current-password" : "new-password"}
        minLength={10}
        maxLength={128}
        description={signin ? undefined : "Use at least 10 characters."}
      />
    </FormLayout>
  );
}

export function PactFields({
  activity,
  frequencies,
}: {
  activity?: string;
  frequencies: string[];
}) {
  const [days, setDays] = useState<number | null>(30);
  const [frequency, setFrequency] = useState(frequencies[0]);

  return (
    <FormLayout defaultOptionality="required">
      <AccountField
        name="activity"
        label="Activity"
        initial={activity}
        maxLength={80}
        placeholder="e.g. Solve a coding problem"
      />
      <NumberInput
        htmlName="days"
        label="Length in days"
        size="lg"
        min={1}
        max={365}
        isIntegerOnly
        hasClear
        value={days}
        onChange={setDays}
        {...requiredInput}
      />
      <Selector
        htmlName="frequency"
        label="Schedule"
        size="lg"
        value={frequency}
        options={frequencies}
        onChange={setFrequency}
      />
      <p className="form-note">
        Submit your proof before midnight Pacific time on each scheduled day. Your friends have 24
        hours after midnight to review it.
      </p>
      <AccountField
        name="consequence"
        label="Missed check-in agreement"
        isOptional
        maxLength={180}
        placeholder="e.g. Schedule a catch-up session"
      />
    </FormLayout>
  );
}

export function InviteCode() {
  return (
    <FormLayout defaultOptionality="required">
      <AccountField
        name="code"
        label="Four-digit invite code"
        inputMode="numeric"
        pattern="[0-9]{4}"
        minLength={4}
        maxLength={4}
        placeholder="0000"
      />
    </FormLayout>
  );
}

export function Submit({ label, fullWidth = false }: { label: string; fullWidth?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      variant="primary"
      size="lg"
      width={fullWidth ? "100%" : undefined}
      label={label}
      isLoading={pending}
    />
  );
}
