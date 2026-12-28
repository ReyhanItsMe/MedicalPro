import { Button } from '@/components/atoms/Button'
import { useUi } from '@/stores/ui'
import { CustomModal } from '../CustomModal'

export function ConfirmDialog() {
  const confirm = useUi((s) => s.confirm)
  return (
    <CustomModal
      open={!!confirm}
      onClose={() => confirm?.done(false)}
      title={confirm?.title ?? ''}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => confirm?.done(false)}>
            Batal
          </Button>
          <Button
            variant={confirm?.danger ? 'primary' : 'primary'}
            onClick={() => confirm?.done(true)}
            className={confirm?.danger ? 'bg-danger hover:bg-pmi-700' : undefined}
          >
            {confirm?.action ?? 'Lanjutkan'}
          </Button>
        </>
      }
    >
      <p className="text-text-secondary">{confirm?.text}</p>
    </CustomModal>
  )
}
