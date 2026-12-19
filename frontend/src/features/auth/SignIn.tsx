import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {VStack} from '@astryxdesign/core/VStack';
import {useState, type FormEvent} from 'react';
import {authUrl, isAuthConfigured, signIn} from '../../services/supabase/auth';

const isLocalAuth = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(authUrl);

export function SignIn({onSignedIn}: {onSignedIn: () => void}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [isBusy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(undefined);
    setBusy(true);
    try {
      await signIn(email.trim(), password);
      onSignedIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <VStack align="center" padding={8} minHeight="100dvh" justify="center">
      <Card maxWidth={420} width="100%" elevation="med" padding={6}>
        <form onSubmit={submit} noValidate>
          <VStack gap={4}>
            <VStack gap={1}>
              <Text type="label" color="accent">ISS EVIDENCE &amp; ACTION COPILOT</Text>
              <Heading level={1}>Sign in</Heading>
              <Text color="secondary">Synthetic demonstration accounts only. No real health records are connected.</Text>
            </VStack>
            {!isAuthConfigured() && (
              <Banner status="warning" title="Sign-in is not configured"
                description="Set SUPABASE_URL (and SUPABASE_PUBLISHABLE_KEY for a hosted project) in the repository's .env, or start the local development sign-in. See the README." />
            )}
            {isLocalAuth && (
              <Banner status="info" title="Local development sign-in"
                description="Signing in through the local emulator (scripts.dev_auth), not Supabase. Accounts are the seeded synthetic demo users." />
            )}
            {error && <Banner status="error" title="Sign-in failed" description={error} />}
            <TextInput label="Email" type="email" value={email} onChange={setEmail} autoComplete="username" isRequired hasAutoFocus
              description="For example supervisor.a@demo.invalid" />
            <TextInput label="Password" type="password" value={password} onChange={setPassword} autoComplete="current-password" isRequired />
            <Button label="Sign in" type="submit" variant="primary" isLoading={isBusy}
              isDisabled={!isAuthConfigured() || !email || !password} />
          </VStack>
        </form>
      </Card>
    </VStack>
  );
}
