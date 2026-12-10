import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { ResetArchiveDialog } from './ResetArchiveDialog'

const counts = { tasks: 320, vocabulary: 12, writing: 3, errors: 4 }

describe('ResetArchiveDialog', () => {
  it('shows the saved backup inventory before allowing the final confirmation', async () => {
    const user = userEvent.setup()
    const onContinue = vi.fn()

    render(
      <ResetArchiveDialog
        stage="review"
        backupStatus="saved"
        counts={counts}
        phrase=""
        error=""
        onPhraseChange={vi.fn()}
        onContinue={onContinue}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    )

    expect(screen.getByRole('dialog')).toHaveTextContent('macOS 已确认备份保存成功')
    expect(screen.getByRole('dialog')).toHaveTextContent('320')
    await user.click(screen.getByRole('button', { name: '继续最终确认' }))
    expect(onContinue).toHaveBeenCalledOnce()
  })

  it('requires the exact RESET phrase and never confirms on Escape', async () => {
    const user = userEvent.setup()
    const onCancel = vi.fn()
    const onConfirm = vi.fn()
    const onPhraseChange = vi.fn()
    const view = render(
      <ResetArchiveDialog
        stage="confirm"
        backupStatus="saved"
        counts={counts}
        phrase="reset"
        error=""
        onPhraseChange={onPhraseChange}
        onContinue={vi.fn()}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    )

    expect(screen.getByRole('button', { name: '永久清除学习档案' })).toBeDisabled()
    await user.type(screen.getByLabelText('确认短语'), '!')
    expect(onPhraseChange).toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onConfirm).not.toHaveBeenCalled()

    view.rerender(
      <ResetArchiveDialog
        stage="confirm"
        backupStatus="saved"
        counts={counts}
        phrase="RESET"
        error=""
        onPhraseChange={onPhraseChange}
        onContinue={vi.fn()}
        onCancel={onCancel}
        onConfirm={onConfirm}
      />,
    )
    await user.click(screen.getByRole('button', { name: '永久清除学习档案' }))
    expect(onConfirm).toHaveBeenCalledOnce()
  })
})
