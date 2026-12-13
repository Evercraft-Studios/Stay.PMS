interface FieldErrorProps {
  id?: string;
  error?: string | null;
}

export function FieldError({ id, error }: FieldErrorProps) {
  if (!error) return null;
  return (
    <p id={id} role="alert" className="mt-1 text-xs font-medium text-red-600">
      {error}
    </p>
  );
}

export function fieldInputBorderClass(hasError: boolean, defaultBorder = 'border-stone-300'): string {
  return hasError ? 'border-red-500 focus:border-red-600 focus:outline-none' : defaultBorder;
}
