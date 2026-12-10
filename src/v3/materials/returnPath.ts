// An RFI episode has no page of its own once its blind listening is submitted, so its prompts
// return to the RFI programmes in the listening catalogue instead of the default textbook list.
const RFI_RETURN = '/listening?group=rfi'

export function materialReturnPath(value: string | null | undefined) {
  if (value === '/listening' || value === RFI_RETURN) return RFI_RETURN
  return value && /^\/library\/(?:cahiers\/[a-z0-9-]+|magazines\/book-[a-f0-9]{16}-a\d{1,4}|books\/book-[a-f0-9]{16}\/pages\/\d+|literature\/[a-z0-9-]+(?:\?paragraph=\d+)?)$/u.test(value) ? value : '/library'
}

export function materialReturnLabel(path: string) {
  return path === RFI_RETURN ? '回到 RFI 节目' : '回到材料'
}
