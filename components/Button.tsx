import { ActivityIndicator, Text, TouchableOpacity } from 'react-native';

interface ButtonProps {
  label: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: 'primary' | 'secondary' | 'danger';
}

const VARIANTS = {
  primary: { container: 'bg-indigo-600', text: 'text-white' },
  secondary: { container: 'bg-gray-100 border border-gray-200', text: 'text-gray-900' },
  danger: { container: 'bg-red-500', text: 'text-white' },
};

export default function Button({
  label,
  onPress,
  loading = false,
  disabled = false,
  variant = 'primary',
}: ButtonProps) {
  const style = VARIANTS[variant];
  const isDisabled = disabled || loading;

  return (
    <TouchableOpacity
      className={`rounded-xl py-4 items-center ${style.container} ${isDisabled ? 'opacity-50' : ''}`}
      onPress={onPress}
      disabled={isDisabled}
      activeOpacity={0.8}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'secondary' ? '#111827' : '#fff'} />
      ) : (
        <Text className={`font-semibold text-base ${style.text}`}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}
