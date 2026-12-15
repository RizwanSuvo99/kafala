'use client';
import { notFound, useParams } from 'next/navigation';
import { useStore } from '@/components/StoreProvider';
import WorkerDirectory from '@/components/WorkerDirectory';
import { LoadingState } from '@/components/ui';

export default function ByNationality() {
  const { code } = useParams();
  const { nationalities } = useStore();
  if (!nationalities) return <LoadingState />;
  const found = nationalities.find((n) => n.slug === code);
  if (!found) notFound();
  return <WorkerDirectory key={found.code} nationality={found.code} title={`${found.adjective} Workers`} />;
}
