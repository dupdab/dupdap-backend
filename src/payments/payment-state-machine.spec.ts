import { InvalidStateTransitionException, PaymentStateMachine, PaymentStatus } from './payment-state-machine';

describe('PaymentStateMachine', () => {
  describe('CONFIRMED transitions (#1203)', () => {
    it('only allows SETTLING from CONFIRMED', () => {
      expect(PaymentStateMachine.allowedTransitions(PaymentStatus.CONFIRMED)).toEqual([PaymentStatus.SETTLING]);
    });

    it('throws InvalidStateTransitionException for CONFIRMED -> CANCELLED', () => {
      expect(() => PaymentStateMachine.assertTransition(PaymentStatus.CONFIRMED, PaymentStatus.CANCELLED)).toThrow(
        InvalidStateTransitionException,
      );
      expect(() => PaymentStateMachine.transition(PaymentStatus.CONFIRMED, PaymentStatus.CANCELLED)).toThrow(
        'Invalid payment state transition: CONFIRMED -> CANCELLED',
      );
      expect(PaymentStateMachine.canTransition(PaymentStatus.CONFIRMED, PaymentStatus.CANCELLED)).toBe(false);
    });

    it.each(Object.values(PaymentStatus).filter((s) => s !== PaymentStatus.SETTLING))(
      'rejects CONFIRMED -> %s',
      (to) => {
        expect(() => PaymentStateMachine.assertTransition(PaymentStatus.CONFIRMED, to)).toThrow(
          InvalidStateTransitionException,
        );
      },
    );

    it('allows CONFIRMED -> SETTLING', () => {
      expect(PaymentStateMachine.transition(PaymentStatus.CONFIRMED, PaymentStatus.SETTLING)).toBe(
        PaymentStatus.SETTLING,
      );
    });
  });

  it('still allows a PENDING payment to be cancelled', () => {
    expect(PaymentStateMachine.canTransition(PaymentStatus.PENDING, PaymentStatus.CANCELLED)).toBe(true);
  });
});
