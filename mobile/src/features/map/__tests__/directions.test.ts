// req: GUIDE-003
import { Linking } from 'react-native';

import { openWalkingDirections, walkingDirectionsUrl } from '../directions';

describe('walking directions', () => {
  const tower = { lat: 38.6916, lng: -9.2160123456 };

  it("hands the place's coordinates to the phone's maps app, on foot", () => {
    expect(walkingDirectionsUrl(tower, 'ios')).toBe(
      'https://maps.apple.com/?daddr=38.691600,-9.216012&dirflg=w',
    );
    expect(walkingDirectionsUrl(tower, 'android')).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=38.691600,-9.216012&travelmode=walking',
    );
  });

  it('never sends a starting point', () => {
    expect(walkingDirectionsUrl(tower, 'ios')).not.toContain('saddr');
    expect(walkingDirectionsUrl(tower, 'android')).not.toContain('origin');
  });

  it('reports when no app opens them', async () => {
    const open = jest.spyOn(Linking, 'openURL');
    open.mockResolvedValueOnce(undefined);
    await expect(openWalkingDirections(tower)).resolves.toBe(true);
    open.mockRejectedValueOnce(new Error('no handler'));
    await expect(openWalkingDirections(tower)).resolves.toBe(false);
    open.mockRestore();
  });
});
