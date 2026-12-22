import { AdminTab } from '@/office/Admin'

export const dynamicParams = false
export const generateStaticParams = () => ['staff', 'roles', 'hours', 'stores', 'tills', 'antennas', 'tax', 'settings', 'audit', 'backups'].map((tab) => ({ tab }))

export default async function Page({ params }: { params: Promise<{ tab: string }> }) { return <AdminTab tab={(await params).tab} /> }
