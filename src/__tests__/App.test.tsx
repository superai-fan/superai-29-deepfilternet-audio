import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import App from '../App';

describe('SuperAI 播客降噪台 UI Workbench', () => {
  it('renders clean minimalist empty state with brand icon and zero pre-populated fake tracks', () => {
    render(<App />);

    expect(screen.getByText('SuperAI 播客降噪台')).toBeInTheDocument();
    const logo = screen.getByAltText('SuperAI 播客降噪台');
    expect(logo).toHaveAttribute('src', './superai-icon.svg');

    // Empty state copy & CTA present, no fake pre-loaded audio
    expect(screen.getByText('拖入播客或人声录音，一键纯净降噪')).toBeInTheDocument();
    expect(screen.getByText('暂无待处理音频')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /载入示例音频/ })).toBeInTheDocument();
  });

  it('loads synthesized sample audio, computes real SNR metrics, supports A/B & spectrogram switching', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /载入示例音频/ }));

    // Track is loaded & processed
    expect(screen.getAllByText('播客示例_含空调底噪与电流声.wav').length).toBeGreaterThan(0);
    expect(screen.getAllByText('精修完成').length).toBeGreaterThan(0);
    expect(screen.getByText('信噪比提升')).toBeInTheDocument();
    expect(screen.getByText('静音底噪降低')).toBeInTheDocument();

    // Switch A/B listening mode
    fireEvent.click(screen.getByRole('button', { name: /原声对比/ }));
    expect(screen.getByText('当前听感：原始音频')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /降噪精修/ }));
    expect(screen.getByText('当前听感：精修人声')).toBeInTheDocument();

    // Switch to spectrogram view
    fireEvent.click(screen.getByRole('button', { name: /频谱热力图/ }));
    expect(screen.getByLabelText('音频频谱热力图画布')).toBeInTheDocument();

    // Switch scene preset & adjust slider & reprocess
    fireEvent.click(screen.getAllByRole('button', { name: '户外采访' })[0]);
    const denoiseSlider = screen.getByLabelText('降噪强度') as HTMLInputElement;
    expect(denoiseSlider.value).toBe('92');

    fireEvent.click(screen.getByRole('button', { name: /应用新参数并重新精修/ }));
    expect(screen.getByText(/场景：户外采访/)).toBeInTheDocument();

    // Export buttons enabled
    expect(screen.getByRole('button', { name: /导出精修音频/ })).toBeEnabled();
    expect(screen.getByRole('button', { name: /导出声学精修报告/ })).toBeEnabled();
  });

  it('opens settings modal with empty "" password-masked credentials and closes on Escape', () => {
    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: '打开偏好设置' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    const urlInput = screen.getByLabelText(/本地音频加速服务地址/) as HTMLInputElement;
    const tokenInput = screen.getByLabelText(/本地服务访问令牌/) as HTMLInputElement;
    const speechInput = screen.getByLabelText(/语音扩展凭据/) as HTMLInputElement;
    const modelInput = screen.getByLabelText(/扩展模型密钥/) as HTMLInputElement;

    for (const input of [urlInput, tokenInput, speechInput, modelInput]) {
      expect(input.value).toBe('');
      expect(input.type).toBe('password');
    }

    // Escape closes modal
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
