import { amountInWords, integerToIndianWords } from './amount-in-words';

describe('integerToIndianWords', () => {
  it.each<[bigint, string]>([
    [0n, 'Zero'],
    [7n, 'Seven'],
    [19n, 'Nineteen'],
    [20n, 'Twenty'],
    [85n, 'Eighty Five'],
    [100n, 'One Hundred'],
    [101n, 'One Hundred One'],
    [999n, 'Nine Hundred Ninety Nine'],
    [1000n, 'One Thousand'],
    [1005n, 'One Thousand Five'],
    [99_999n, 'Ninety Nine Thousand Nine Hundred Ninety Nine'],
    [100_000n, 'One Lakh'],
    [118_000n, 'One Lakh Eighteen Thousand'],
    [2_500_000n, 'Twenty Five Lakh'],
    [9_999_999n, 'Ninety Nine Lakh Ninety Nine Thousand Nine Hundred Ninety Nine'],
    [10_000_000n, 'One Crore'],
    [12_34_56_789n, 'Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine'],
    [1_00_00_00_000n, 'One Hundred Crore'],
    [10_000_00_00_000n, 'Ten Thousand Crore'],
    [1_00_000_00_00_000n, 'One Lakh Crore'],
  ])('%s → %s', (n, words) => {
    expect(integerToIndianWords(n)).toBe(words);
  });
});

describe('amountInWords', () => {
  it('uses Indian Rupees and paise', () => {
    expect(amountInWords('118000.50')).toBe('Indian Rupees One Lakh Eighteen Thousand and Fifty Paise Only');
    expect(amountInWords('751034.40')).toBe(
      'Indian Rupees Seven Lakh Fifty One Thousand Thirty Four and Forty Paise Only',
    );
    expect(amountInWords('0.05')).toBe('Indian Rupees Zero and Five Paise Only');
    expect(amountInWords('10000000')).toBe('Indian Rupees One Crore Only');
  });

  it('ignores a sign and pads/truncates the fraction to two digits', () => {
    expect(amountInWords('-12.5')).toBe('Indian Rupees Twelve and Fifty Paise Only');
    expect(amountInWords('1.999')).toBe('Indian Rupees One and Ninety Nine Paise Only');
  });

  it('names other currencies', () => {
    expect(amountInWords('1250.75', 'USD')).toBe(
      'US Dollars One Thousand Two Hundred Fifty and Seventy Five Cents Only',
    );
    expect(amountInWords('3', 'SGD')).toBe('SGD Three Only');
  });

  it('rejects non-numeric input', () => {
    expect(() => amountInWords('12,000')).toThrow('Invalid amount');
  });
});
