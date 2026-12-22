import {
  HOLDER_DIRECT_FIELDS,
  HOLDER_REQUEST_FIELDS,
  PHOTO_FIELDS,
  blockedChanges,
  describeChangedFields,
  diffFields,
  fieldLabel,
  pickDefined,
} from './profile-changes.policy';

describe('profile change policy', () => {
  describe('field lists', () => {
    it.each(['student', 'individual', 'employee'] as const)(
      '%s: a field is either changed directly or needs approval, never both',
      (type) => {
        const direct = new Set(HOLDER_DIRECT_FIELDS[type]);
        const requested = HOLDER_REQUEST_FIELDS[type];
        const overlap = requested.filter((field) => direct.has(field));
        expect(overlap).toEqual([]);
      },
    );

    it('keeps the card and identity-number fields out of holder direct edits', () => {
      for (const type of ['student', 'individual', 'employee'] as const) {
        expect(HOLDER_DIRECT_FIELDS[type]).not.toContain('fullName');
        expect(HOLDER_DIRECT_FIELDS[type]).not.toContain('dateOfBirth');
        expect(HOLDER_DIRECT_FIELDS[type]).not.toContain('cardNumber');
        expect(HOLDER_DIRECT_FIELDS[type]).not.toContain('status');
      }
    });

    it('treats a name change as needing approval for every holder type', () => {
      for (const type of ['student', 'individual', 'employee'] as const) {
        expect(HOLDER_REQUEST_FIELDS[type]).toContain('fullName');
      }
    });

    it('lists photo fields separately from the request fields', () => {
      expect(PHOTO_FIELDS).toEqual(['photoUrl', 'photoPublicId']);
    });
  });

  describe('diffFields', () => {
    it('reports only fields whose values changed, with before and after', () => {
      const changes = diffFields(
        { contactNumber: '03001234567', email: 'a@x.com' },
        { contactNumber: '03007654321', email: 'a@x.com' },
        ['contactNumber', 'email'],
      );
      expect(changes).toEqual({
        contactNumber: { from: '03001234567', to: '03007654321' },
      });
    });

    it('treats null and a missing value as the same', () => {
      const changes = diffFields({ address: null }, { address: undefined }, ['address']);
      expect(changes).toEqual({});
    });

    it('does not report a field that was not sent', () => {
      const changes = diffFields({ city: 'Lahore' }, { city: 'Karachi' }, ['address']);
      expect(changes).toEqual({});
    });

    it('never reports the photo cleanup key as a change', () => {
      const changes = diffFields(
        { photoUrl: 'old', photoPublicId: 'p1' },
        { photoUrl: 'new', photoPublicId: 'p2' },
        ['photoUrl', 'photoPublicId'],
      );
      expect(Object.keys(changes)).toEqual(['photoUrl']);
    });

    it('compares dates by value', () => {
      const changes = diffFields(
        { dateOfBirth: '2010-05-01' },
        { dateOfBirth: '2010-05-01' },
        ['dateOfBirth'],
      );
      expect(changes).toEqual({});
    });
  });

  describe('pickDefined', () => {
    it('keeps only the listed keys that were sent', () => {
      expect(
        pickDefined(
          { contactNumber: '0300', email: undefined, fullName: 'X', other: 1 },
          ['contactNumber', 'email'],
        ),
      ).toEqual({ contactNumber: '0300' });
    });
  });

  describe('blockedChanges', () => {
    it('flags a changed field that is not directly editable, and ignores unchanged ones', () => {
      const blocked = blockedChanges(
        { contactNumber: '0300', fullName: 'Ali' },
        { contactNumber: '0311', fullName: 'Ali Raza' },
        HOLDER_DIRECT_FIELDS.individual,
      );
      expect(blocked).toEqual(['fullName']);
    });

    it('does not flag a non-editable field that is sent unchanged', () => {
      const blocked = blockedChanges(
        { fullName: 'Ali' },
        { fullName: 'Ali' },
        HOLDER_DIRECT_FIELDS.individual,
      );
      expect(blocked).toEqual([]);
    });
  });

  describe('labels', () => {
    it('turns field keys into readable labels', () => {
      expect(fieldLabel('contactNumber')).toBe('Contact number');
      expect(fieldLabel('dateOfBirth')).toBe('Date of birth');
    });

    it('lists changed fields for an email', () => {
      expect(
        describeChangedFields({
          contactNumber: { from: 'a', to: 'b' },
          email: { from: 'c', to: 'd' },
        }),
      ).toBe('Contact number, Email');
    });
  });
});
