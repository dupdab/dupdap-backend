import {
  InvalidStateTransitionException,
  PaymentStateMachine,
  PaymentStatus,
} from './payment-state-machine';

describe('PaymentStateMachine', () => {
  it('allows only SETTLING as the next state from CONFIRMED', () => {
    expect(PaymentStateMachine.allowedTransitions(PaymentStatus.CONFIRMED)).toEqual([
      PaymentStatus.SETTLING,
    ]);
  });

  it('rejects CONFIRMED -> CANCELLED because customer funds are already deposited', () => {
    expect(() =>
      PaymentStateMachine.transition(PaymentStatus.CONFIRMED, PaymentStatus.CANCELLED),
    ).toThrow(InvalidStateTransitionException);
  });
});
