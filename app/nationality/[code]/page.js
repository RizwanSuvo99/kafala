'use client';
import { useParams } from 'next/navigation';
import WorkerDirectory from '@/components/WorkerDirectory';
import { NATIONS } from '@/data/options';

export default function ByNationality() {
  const { code } = useParams();
  const found = Object.entries(NATIONS).find(([, n]) => n.slug === code);
  if (!found) return <WorkerDirectory title="All Workers" />;
  return <WorkerDirectory key={found[0]} nationality={found[0]} title={`${found[1].adjective} Workers`} />;
}
