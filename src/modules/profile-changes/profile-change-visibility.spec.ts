import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ProfileAuditService } from './profile-audit.service';
import { ProfileChangeRequestsService } from './profile-change-requests.service';
import { StudentChangeRequestDto } from '../students/dto/student-change-request.dto';
import { IndividualChangeRequestDto } from '../individuals/dto/individual-change-request.dto';
import { EmployeeChangeRequestDto } from '../corporate/dto/employee-change-request.dto';

function makeAudit(adminEmail: string | undefined) {
  const sendMail = jest.fn().mockResolvedValue(undefined);
  const audit = new ProfileAuditService(
    {} as never,
    {} as never,
    { sendMail } as never,
    { get: jest.fn().mockReturnValue(adminEmail) } as never,
  );
  return { audit, sendMail };
}

describe('admin notification for change requests', () => {
  it('mails the configured admin address with field names and the holder note, never values', async () => {
    const { audit, sendMail } = makeAudit('admin@example.test');

    await audit.notifyAdminOfRequest({
      entityType: 'student',
      holderName: 'Ayesha Khan',
      fields: { fullName: { from: 'Old Name', to: 'Zephyr Quill' } },
      holderNote: 'Name corrected after marriage',
    });

    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe('admin@example.test');
    expect(mail.subject).toContain('Ayesha Khan');
    expect(mail.text).toContain('Name corrected after marriage');
    expect(mail.text).toContain('Profile Requests');
    expect(mail.text).not.toContain('Zephyr Quill');
    expect(mail.text).not.toContain('Old Name');
  });

  it('sends nothing when no admin address is configured', async () => {
    const { audit, sendMail } = makeAudit(undefined);

    await audit.notifyAdminOfRequest({
      entityType: 'employee',
      holderName: 'Bilal',
      fields: { cnicNumber: { from: null, to: '1234512345671' } },
      holderNote: null,
    });

    expect(sendMail).not.toHaveBeenCalled();
  });
});

describe('holder view of own change requests', () => {
  it('returns status and labelled fields, hides the internal photo key, and limits to 20 newest', async () => {
    const find = jest.fn().mockResolvedValue([
      {
        id: 'r1',
        status: 'approved',
        holderNote: null,
        createdAt: new Date('2026-12-01'),
        reviewedAt: new Date('2026-12-02'),
        reviewNote: 'Checked against B-form',
        proposed: { fullName: 'New', photoUrl: 'https://img', photoPublicId: 'pid' },
      },
    ]);
    const service = new ProfileChangeRequestsService(
      { find } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const rows = await service.listOwn('student', 'student-1');

    expect(find).toHaveBeenCalledWith({
      where: { entityType: 'student', entityId: 'student-1' },
      order: { createdAt: 'DESC' },
      take: 20,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 'r1',
      status: 'approved',
      reviewNote: 'Checked against B-form',
    });
    expect(rows[0].fields).toEqual(['Full name', 'Photo']);
    expect(rows[0]).not.toHaveProperty('proposed');
  });
});

describe('holder change-request DTOs accept an optional note', () => {
  const cases = [
    ['student', StudentChangeRequestDto, { fullName: 'Ali' }],
    ['individual', IndividualChangeRequestDto, { fullName: 'Ali' }],
    ['employee', EmployeeChangeRequestDto, { fullName: 'Ali' }],
  ] as const;

  it.each(cases)('%s: a request without a note is valid', async (_name, Dto, body) => {
    const errors = await validate(plainToInstance(Dto, body));
    expect(errors).toHaveLength(0);
  });

  it.each(cases)('%s: a note longer than 500 characters is rejected', async (_name, Dto, body) => {
    const errors = await validate(
      plainToInstance(Dto, { ...body, holderNote: 'x'.repeat(501) }),
    );
    expect(errors.map((e) => e.property)).toContain('holderNote');
  });

  it.each(cases)('%s: a note within the limit is accepted', async (_name, Dto, body) => {
    const errors = await validate(
      plainToInstance(Dto, { ...body, holderNote: 'Name changed after marriage' }),
    );
    expect(errors).toHaveLength(0);
  });
});
