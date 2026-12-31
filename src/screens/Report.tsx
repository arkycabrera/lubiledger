import { Card, Screen } from '../components/ui'
import { t } from '../i18n'

// Milestone 5 replaces this with the full quarterly report and CSV/XLSX export.
export default function Report() {
  return (
    <Screen title={t.report.title} back="/">
      <Card>{t.report.comingSoon}</Card>
    </Screen>
  )
}
