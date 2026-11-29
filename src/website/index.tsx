import { Container, Stack, Group, Title, Text, Anchor, List, Image } from '@mantine/core';
import type { ReactNode } from 'react';
import { AccentList } from '@/website/components/AccentedList';

const InstallSteps = ({ children }: { children: ReactNode }) => (
  <List
    type="ordered"
    withPadding
    styles={{ itemLabel: { marginInlineStart: '0.35em' } }}
  >
    {children}
  </List>
);

const screenshotStyle = { border: '1px solid rgba(255, 255, 255, 0.12)' };

export default function Website() {
  return (
    <Container size="sm" px="md" pt="xl" pb="xl">
      <Stack gap="md">
        <Title order={1}>
          Meditation Gong
        </Title>
        <Text>
          Meditation Gong is an app that plays a gong sound
          at the beginning and end of a chosen time interval. Intended primarily for seated or walking
          meditation.
        </Text>
        <Text>
          The app is available as a native Android <Anchor href='https://github.com/omer-g/meditation-app/releases/latest'>phone app</Anchor> (recommended),
          a Windows <Anchor href='https://github.com/omer-g/meditation-app/releases/latest'>desktop app</Anchor>, and
          a <Anchor href='https://meditation-gong.onrender.com/' target='_blank' rel="noopener noreferrer">web app</Anchor>. The
          phone and desktop apps are fully offline and can be used without internet or in airplane mode.
        </Text>
        <Title order={5} mt="md">Usage</Title>
        <AccentList>
          <List.Item>Select a duration (5, 10, 20, 30, or 45 minutes)</List.Item>
          <List.Item>Press the round button to start</List.Item>
        </AccentList>
        <Title order={5} mt="md">Notes</Title>
        <AccentList>
          <List.Item>Pressing the round button again stops the timer</List.Item>
          <List.Item>
            Clicking anywhere outside the button toggles a progress bar
          </List.Item>
          <List.Item>
            On the phone app, the end gong plays reliably even with screen off
          </List.Item>
          <List.Item>
            On the web app, keep the app foregrounded to ensure the end gong plays
          </List.Item>
          <List.Item>
            On the desktop app, the computer stays awake during a session (the screen can still turn off)
          </List.Item>
          <List.Item>
            On the desktop app, right-click for options such as Always on top; double-click the background for fullscreen
          </List.Item>
        </AccentList>
        <Title order={5} mt="md">Install</Title>
        <Title order={6}>Android</Title>
        <InstallSteps>
          <List.Item>
            On an Android phone, open the <Anchor href='https://github.com/omer-g/meditation-app/releases/latest'>latest release</Anchor> and download the <code>.apk</code> file
          </List.Item>
          <List.Item>Tap the downloaded file (in the <b>Downloads</b> / <b>Files</b> app) to start installing</List.Item>
          <List.Item>If prompted, allow installing unknown apps, then tap <b>Install</b> (or <b>Install anyway</b>)</List.Item>
          <List.Item>Open <b>Meditation Gong</b> from the Home screen</List.Item>
        </InstallSteps>
        <Title order={6}>Windows</Title>
        <InstallSteps>
          <List.Item>
            On a Windows PC, open the <Anchor href='https://github.com/omer-g/meditation-app/releases/latest'>latest release</Anchor> and download the <code>Setup.exe</code> file
          </List.Item>
          <List.Item>Run it. If Windows warns that it doesn't recognize the app, click <b>More info</b>, then <b>Run anyway</b></List.Item>
          <List.Item>Open <b>Meditation Gong</b> from the Start menu</List.Item>
        </InstallSteps>
        <Title order={5} mt="md">Code</Title>
        <Text>
          The source code is available on <Anchor href="https://github.com/omer-g/meditation-app">GitHub</Anchor> under MIT license.
        </Text>
        <Title order={5} mt="md">Audio Attribution</Title>
        <Text>
          The gong audio files used in this app are from <Anchor href="https://www.sagemeditation.com/free-online-meditation-gong-timer/" target="_blank" rel="noopener noreferrer">Sage Meditation</Anchor> and
          used with permission. They are <b>not</b> covered by the MIT license.
        </Text>
        <Title order={5} mt="md">Screenshots</Title>
        <Group gap="md" align="flex-start">
          <Image
            src="./images/screenshot.jpg"
            w={200}
            radius="sm"
            alt="Meditation Gong phone app"
            style={screenshotStyle}
          />
          <Image
            src="./images/screenshot-desktop.png"
            w={155}
            radius="sm"
            alt="Meditation Gong desktop app window"
            style={screenshotStyle}
          />
        </Group>
      </Stack>
    </Container>
  );
}
