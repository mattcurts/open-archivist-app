import easConfig from './eas.json';

test('development profile targets a real device APK', () => {
  expect(easConfig.build.development.developmentClient).toBe(true);
  expect(easConfig.build.development.android.buildType).toBe('apk');
  expect(easConfig.build.development.ios.simulator).toBe(false);
});

test('development-simulator profile extends development and enables the iOS simulator', () => {
  const simulatorProfile = easConfig.build['development-simulator'];
  expect(simulatorProfile.extends).toBe('development');
  expect(simulatorProfile.ios.simulator).toBe(true);
});

test('development-simulator profile does not define its own android config', () => {
  const simulatorProfile = easConfig.build['development-simulator'];
  expect('android' in simulatorProfile).toBe(false);
});
