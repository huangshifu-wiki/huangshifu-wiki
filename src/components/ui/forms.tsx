import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import * as RadioGroupPrimitive from '@radix-ui/react-radio-group'
import * as SwitchPrimitive from '@radix-ui/react-switch'
import { Check, ChevronDown } from '@/src/components/icons'
import React, { createContext, useContext, useId } from 'react'
import { buttonSizeClasses } from './actions'
import { cn } from './utils'

type FieldContextValue = {
  controlId: string
  describedBy?: string
  invalid: boolean
  required: boolean
}

const FieldContext = createContext<FieldContextValue | null>(null)

export interface FieldProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode
  description?: React.ReactNode
  error?: React.ReactNode
  required?: boolean
  labelAddon?: React.ReactNode
  controlId?: string
}

export const Field = React.forwardRef<HTMLDivElement, FieldProps>(
  (
    {
      label,
      description,
      error,
      required = false,
      labelAddon,
      controlId: controlIdProp,
      className,
      children,
      ...props
    },
    ref
  ) => {
    const generatedId = useId()
    const controlId = controlIdProp ?? `field-${generatedId}`
    const descriptionId = description ? `${controlId}-description` : undefined
    const errorId = error ? `${controlId}-error` : undefined
    const describedBy = [descriptionId, errorId].filter(Boolean).join(' ') || undefined

    return (
      <FieldContext.Provider value={{ controlId, describedBy, invalid: Boolean(error), required }}>
        <div ref={ref} className={cn('space-y-1.5', className)} {...props}>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor={controlId} className="block text-sm font-medium text-text-primary">
              {label}
              {required && (
                <span className="ml-1 text-[var(--color-error)]" aria-hidden="true">
                  *
                </span>
              )}
            </label>
            {labelAddon}
          </div>
          {children}
          {description && (
            <p id={descriptionId} className="text-xs leading-relaxed text-text-muted">
              {description}
            </p>
          )}
          {error && (
            <p id={errorId} className="text-xs text-[var(--color-error)]" role="alert">
              {error}
            </p>
          )}
        </div>
      </FieldContext.Provider>
    )
  }
)
Field.displayName = 'Field'

/** 多个控件共同组成一个字段时，错误和焦点仍归属于这一组。 */
export const FieldGroup = React.forwardRef<
  HTMLFieldSetElement,
  React.FieldsetHTMLAttributes<HTMLFieldSetElement> & { name: string; error?: string }
>(function FieldGroup({ name, error, children, className, ...props }, ref) {
  const errorId = useId()
  return (
    <fieldset
      {...props}
      ref={ref}
      data-field={name}
      tabIndex={-1}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      className={cn('min-w-0', className)}
    >
      {children}
      {error && (
        <p role="alert" className="theme-text-error text-sm" id={errorId}>
          {error}
        </p>
      )}
    </fieldset>
  )
})
FieldGroup.displayName = 'FieldGroup'

export const controlVariants = (className?: string) =>
  cn(
    'ui-control min-h-9 w-full rounded border border-[var(--book-control-line)] bg-[var(--book-panel-bg)] px-3 py-1.5 text-base leading-5 md:text-sm text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-brand-gold focus:shadow-[var(--book-focus-ring)] disabled:cursor-not-allowed disabled:opacity-50 read-only:bg-surface-alt',
    className
  )

export const useFieldProps = (
  id?: string,
  describedBy?: string,
  invalid?: React.AriaAttributes['aria-invalid'],
  required?: boolean
) => {
  const field = useContext(FieldContext)
  return {
    id: id ?? field?.controlId,
    'aria-describedby': describedBy ?? field?.describedBy,
    'aria-invalid': invalid ?? (field?.invalid || undefined),
    required: required ?? field?.required,
  }
}

// 浏览器对原生日期/时间输入默认允许最多 6 位年份，缺省时统一限制为 4 位年份
const DATE_INPUT_DEFAULT_MAX: Partial<Record<React.HTMLInputTypeAttribute, string>> = {
  date: '9999-12-31',
  'datetime-local': '9999-12-31T23:59',
  month: '9999-12',
  week: '9999-W52',
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(
  (
    {
      className,
      id,
      'aria-describedby': describedBy,
      'aria-invalid': invalid,
      required,
      type,
      max,
      ...props
    },
    ref
  ) => (
    <input
      ref={ref}
      type={type}
      max={max ?? (type ? DATE_INPUT_DEFAULT_MAX[type] : undefined)}
      className={controlVariants(className)}
      {...useFieldProps(id, describedBy, invalid, required)}
      {...props}
    />
  )
)
Input.displayName = 'Input'

export const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(
  (
    { className, id, 'aria-describedby': describedBy, 'aria-invalid': invalid, required, ...props },
    ref
  ) => (
    <textarea
      ref={ref}
      className={controlVariants(cn('min-h-28 resize-y py-2 leading-6', className))}
      {...useFieldProps(id, describedBy, invalid, required)}
      {...props}
    />
  )
)
Textarea.displayName = 'Textarea'

export const Select = React.forwardRef<
  HTMLSelectElement,
  React.SelectHTMLAttributes<HTMLSelectElement>
>(
  (
    { className, id, 'aria-describedby': describedBy, 'aria-invalid': invalid, required, ...props },
    ref
  ) => (
    <div className="relative">
      <select
        ref={ref}
        className={controlVariants(cn('peer appearance-none pr-10', className))}
        {...useFieldProps(id, describedBy, invalid, required)}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted peer-disabled:opacity-50"
      />
    </div>
  )
)
Select.displayName = 'Select'

export interface CheckboxProps extends Omit<
  React.ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>,
  'children'
> {
  label?: React.ReactNode
}

export const Checkbox = React.forwardRef<
  React.ElementRef<typeof CheckboxPrimitive.Root>,
  CheckboxProps
>(({ className, label, id: idProp, ...props }, ref) => {
  const generatedId = useId()
  const id = idProp ?? `checkbox-${generatedId}`
  const control = (
    <CheckboxPrimitive.Root
      ref={ref}
      id={id}
      className={cn(
        'flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border border-[var(--book-control-line)] bg-[var(--book-panel-bg)]',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-brand-gold data-[state=checked]:bg-[var(--color-theme-accent)] data-[state=checked]:text-[var(--color-theme-accent-contrast)]',
        className
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator>
        <Check className="h-3.5 w-3.5" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  )

  return label === undefined ? (
    control
  ) : (
    <label
      htmlFor={id}
      className="ui-choice-label inline-flex cursor-pointer items-center gap-2 text-sm text-text-primary"
    >
      {control}
      {label}
    </label>
  )
})
Checkbox.displayName = 'Checkbox'

export const RadioGroup = RadioGroupPrimitive.Root

export interface SegmentedControlOption {
  value: string
  label: React.ReactNode
  disabled?: boolean
}

export interface SegmentedControlProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'onChange'
> {
  value: string
  options: readonly SegmentedControlOption[]
  onValueChange: (value: string) => void
  disabled?: boolean
}

// 分段选择器使用独立的轨道和选项样式，避免复用主按钮的悬停位移与阴影
export const SegmentedControl = React.forwardRef<HTMLDivElement, SegmentedControlProps>(
  ({ value, options, onValueChange, disabled = false, className, ...props }, ref) => (
    <div
      ref={ref}
      className={cn('ui-segmented-control flex min-w-0 w-full gap-1 rounded p-1', className)}
      role="group"
      {...props}
    >
      {options.map((option) => {
        const isSelected = value === option.value
        const isDisabled = disabled || Boolean(option.disabled)
        return (
          <button
            key={option.value}
            type="button"
            disabled={isDisabled}
            aria-pressed={isSelected}
            className={cn(
              'ui-button ui-segmented-option inline-flex min-w-0 flex-1 select-none items-center justify-center whitespace-nowrap rounded font-medium',
              buttonSizeClasses.sm,
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] focus-visible:ring-offset-1 focus-visible:ring-offset-surface',
              'disabled:pointer-events-none disabled:opacity-50'
            )}
            onClick={() => onValueChange(option.value)}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
)
SegmentedControl.displayName = 'SegmentedControl'

export interface RadioGroupItemProps extends React.ComponentPropsWithoutRef<
  typeof RadioGroupPrimitive.Item
> {
  label: React.ReactNode
}

export const RadioGroupItem = React.forwardRef<
  React.ElementRef<typeof RadioGroupPrimitive.Item>,
  RadioGroupItemProps
>(({ className, label, id: idProp, ...props }, ref) => {
  const generatedId = useId()
  const id = idProp ?? `radio-${generatedId}`
  return (
    <label
      htmlFor={id}
      className="ui-choice-label inline-flex cursor-pointer items-center gap-2 text-sm text-text-primary"
    >
      <RadioGroupPrimitive.Item
        ref={ref}
        id={id}
        className={cn(
          'flex h-5 w-5 items-center justify-center rounded-full border border-[var(--book-control-line)] bg-[var(--book-panel-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] disabled:opacity-50',
          className
        )}
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="h-2.5 w-2.5 rounded-full bg-[var(--color-theme-accent)]" />
      </RadioGroupPrimitive.Item>
      {label}
    </label>
  )
})
RadioGroupItem.displayName = 'RadioGroupItem'

export interface SwitchProps extends Omit<
  React.ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>,
  'children'
> {
  label?: React.ReactNode
}

export const Switch = React.forwardRef<React.ElementRef<typeof SwitchPrimitive.Root>, SwitchProps>(
  ({ className, label, id: idProp, ...props }, ref) => {
    const generatedId = useId()
    const id = idProp ?? `switch-${generatedId}`
    const control = (
      <SwitchPrimitive.Root
        ref={ref}
        id={id}
        className={cn(
          'relative h-6 w-11 shrink-0 rounded-full border border-[var(--book-control-line)] bg-[var(--color-theme-surface-alt)] transition-colors data-[state=checked]:border-brand-gold data-[state=checked]:bg-brand-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-theme-accent)] disabled:cursor-not-allowed disabled:opacity-50',
          className
        )}
        {...props}
      >
        <SwitchPrimitive.Thumb className="block h-4 w-4 translate-x-1 rounded-full bg-[var(--color-theme-accent-contrast)] shadow-[var(--shadow-brand-soft)] transition-transform data-[state=checked]:translate-x-6" />
      </SwitchPrimitive.Root>
    )

    return label === undefined ? (
      control
    ) : (
      <label
        htmlFor={id}
        className="ui-choice-label inline-flex cursor-pointer items-center gap-3 text-sm text-text-primary"
      >
        {control}
        {label}
      </label>
    )
  }
)
Switch.displayName = 'Switch'
