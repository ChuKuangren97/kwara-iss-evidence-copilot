import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {Divider} from '@astryxdesign/core/Divider';
import {Drawer} from '@astryxdesign/core/Drawer';
import {Heading} from '@astryxdesign/core/Heading';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {useState} from 'react';
import {useApi} from '../../hooks/useApi';
import {api} from '../../services/api/client';
import {downloadDocument} from '../documents/download';
import {humanize} from '../ui/labels';
import {Loaded} from '../ui/PageState';

export function Field({label, children}: {label: string; children: React.ReactNode}) {
  return (
    <VStack gap={0.5}>
      <Text type="label" color="secondary">{label}</Text>
      {typeof children === 'string' ? <Text>{children}</Text> : children}
    </VStack>
  );
}

/** One evidence item with its source location, extraction details and source document. */
export function EvidenceInspector({evidenceId, onClose}: {evidenceId: string | null; onClose: () => void}) {
  const state = useApi(async signal => {
    if (!evidenceId) return null;
    const item = await api.evidenceItem(evidenceId, signal);
    return {item, doc: await api.document(item.source_document_id, signal)};
  }, [evidenceId]);
  const [downloadError, setDownloadError] = useState<string>();

  return (
    <Drawer isOpen={evidenceId !== null} onOpenChange={open => !open && onClose()} label="Evidence inspector" width={480} padding={5}>
      <Loaded state={state} label="the evidence item">
        {data => data && (
          <VStack gap={4}>
            <VStack gap={1}>
              <Text type="label" color="accent">SOURCE EVIDENCE</Text>
              <Heading level={2}>{data.doc.file_name}</Heading>
              <Text type="code">{data.item.location_reference}</Text>
            </VStack>
            <Card variant="muted" padding={4}><Text>{data.item.extracted_text}</Text></Card>
            <HStack gap={2} wrap="wrap">
              <Badge label={humanize(data.item.human_review_status)} variant={data.item.human_review_status === 'human_verified' ? 'success' : 'neutral'} />
              <Badge label={humanize(data.item.observation_type)} />
              {data.doc.is_synthetic && <Badge label="Synthetic" variant="info" />}
            </HStack>
            <Divider />
            <Field label="Supervision period">{data.doc.supervision_period}</Field>
            <Field label="Document type">{humanize(data.doc.document_type)}</Field>
            <Field label="Extraction">{`${data.item.extraction_method} · confidence ${Math.round(data.item.extraction_confidence * 100)}% (of the extraction, not of the claim)`}</Field>
            {data.item.embedding_provider && (
              <Field label="Search index">{data.item.embedding_provider === 'mock'
                ? `Mock embedding (${data.item.embedding_model}): word hashing, not a semantic model`
                : `Embedding: ${data.item.embedding_provider} · ${data.item.embedding_model}`}</Field>
            )}
            {Object.keys(data.item.structured).length > 0 && (
              <Field label="Structured observation">
                <VStack gap={0.5}>
                  {Object.entries(data.item.structured).filter(([, v]) => v !== null && v !== false).map(([k, v]) => (
                    <Text key={k} type="supporting">{humanize(k)}: <Text type="code">{String(v)}</Text></Text>
                  ))}
                </VStack>
              </Field>
            )}
            {data.item.supersedes_id && <Text type="supporting" color="secondary">This is a corrected version; the original is kept.</Text>}
            <Button label="Download source document" onClick={() => downloadDocument(data.doc).catch(e => setDownloadError(e.message))} />
            {downloadError && <Text color="secondary">Download failed: {downloadError}</Text>}
          </VStack>
        )}
      </Loaded>
    </Drawer>
  );
}
