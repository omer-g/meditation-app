import { Container, Stack, Title, Text, Anchor, List, Image } from '@mantine/core';
import { AccentList } from '@/website/components/AccentedList';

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
          The app is available as a native Android <Anchor href='https://github.com/omer-g/meditation-app/releases/latest'>phone app</Anchor> (recommended) and
          as a <Anchor href='https://meditation-gong.onrender.com/' target='_blank' rel="noopener noreferrer">web app</Anchor>. The
          phone app is fully offline and can be used without internet or in airplane mode.
        </Text>
        <Title order={5}>Usage</Title>
        <AccentList>
          <List.Item>Select a duration (5, 10, 20, or 30 minutes)</List.Item>
          <List.Item>Press the round button to start</List.Item>
        </AccentList>
        <Title order={5}>Notes</Title>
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
        </AccentList>
        <Title order={5}>Code</Title>
        <AccentList>
          <List.Item>The source code is available on <Anchor href="https://github.com/omer-g/meditation-app">GitHub</Anchor> under MIT license</List.Item>
        </AccentList>
        <Title order={5}>Audio Attribution</Title>
        <Text>
          The gong audio files used in this app are from <Anchor href="https://www.sagemeditation.com/free-online-meditation-gong-timer/" target="_blank" rel="noopener noreferrer">Sage Meditation</Anchor> and
          used with permission. They are <b>not</b> covered by the MIT license.
        </Text>
        <Title order={5}>Screenshot</Title>
        <Image
          src="./images/screenshot.jpg"
          w={200}
          radius="sm"
          alt="Meditation Gong app screen"
          style={{ alignSelf: 'flex-start', border: '1px solid rgba(255, 255, 255, 0.12)' }}
        />
      </Stack>
    </Container>
  );
}
