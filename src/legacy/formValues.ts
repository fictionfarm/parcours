export function formText(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

export function formNumber(form: FormData, name: string): number {
  return Number(formText(form, name))
}
