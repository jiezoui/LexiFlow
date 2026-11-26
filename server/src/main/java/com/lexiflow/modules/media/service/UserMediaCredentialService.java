package com.lexiflow.modules.media.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.lexiflow.common.exception.BusinessException;
import com.lexiflow.modules.media.MediaProperties;
import com.lexiflow.modules.media.entity.UserMediaCredentialEntity;
import com.lexiflow.modules.media.mapper.UserMediaCredentialMapper;
import com.lexiflow.modules.media.vo.BilibiliCredentialStatusVo;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.util.Base64;

@Slf4j
@Service
public class UserMediaCredentialService {

    public static final String PROVIDER_BILIBILI_SESSDATA = "BILIBILI_SESSDATA";
    private static final int GCM_IV_BYTES = 12;
    private static final int GCM_TAG_BITS = 128;

    private final UserMediaCredentialMapper credentialMapper;
    private final MediaProperties mediaProperties;
    private final SecretKeySpec aesKey;
    private final SecureRandom secureRandom = new SecureRandom();

    public UserMediaCredentialService(
            UserMediaCredentialMapper credentialMapper,
            MediaProperties mediaProperties,
            @Value("${LEXIFLOW_MASTER_KEY:${lexiflow.jwt.secret}}") String masterSecret
    ) {
        this.credentialMapper = credentialMapper;
        this.mediaProperties = mediaProperties == null ? new MediaProperties() : mediaProperties;
        this.aesKey = deriveKey(masterSecret);
    }

    public BilibiliCredentialStatusVo getBilibiliStatus(Long userId) {
        UserMediaCredentialEntity entity = find(userId, PROVIDER_BILIBILI_SESSDATA);
        boolean configured = entity != null && StringUtils.hasText(entity.getEncryptedValue());
        boolean hasServerDefault = StringUtils.hasText(mediaProperties.getBilibiliSessdata());
        return new BilibiliCredentialStatusVo(
                configured,
                hasServerDefault,
                configured ? entity.getMaskedTail() : null,
                entity == null ? null : entity.getUpdatedAt()
        );
    }

    @Transactional
    public BilibiliCredentialStatusVo saveBilibiliSessdata(Long userId, String rawInput) {
        String normalized = normalizeSessdata(rawInput);
        if (!StringUtils.hasText(normalized)) {
            throw new BusinessException("请输入有效的 B 站 SESSDATA");
        }
        String encrypted = encrypt(normalized);
        String tail = maskTail(normalized);
        LocalDateTime now = LocalDateTime.now();

        UserMediaCredentialEntity existing = find(userId, PROVIDER_BILIBILI_SESSDATA);
        if (existing == null) {
            UserMediaCredentialEntity created = UserMediaCredentialEntity.builder()
                    .userId(userId)
                    .provider(PROVIDER_BILIBILI_SESSDATA)
                    .encryptedValue(encrypted)
                    .maskedTail(tail)
                    .createdAt(now)
                    .updatedAt(now)
                    .build();
            credentialMapper.insert(created);
        } else {
            existing.setEncryptedValue(encrypted);
            existing.setMaskedTail(tail);
            existing.setUpdatedAt(now);
            credentialMapper.updateById(existing);
        }
        return new BilibiliCredentialStatusVo(
                true,
                StringUtils.hasText(mediaProperties.getBilibiliSessdata()),
                tail,
                now
        );
    }

    @Transactional
    public BilibiliCredentialStatusVo deleteBilibiliSessdata(Long userId) {
        credentialMapper.delete(new LambdaQueryWrapper<UserMediaCredentialEntity>()
                .eq(UserMediaCredentialEntity::getUserId, userId)
                .eq(UserMediaCredentialEntity::getProvider, PROVIDER_BILIBILI_SESSDATA));
        return new BilibiliCredentialStatusVo(
                false,
                StringUtils.hasText(mediaProperties.getBilibiliSessdata()),
                null,
                null
        );
    }

    public String resolveBilibiliSessdata(Long userId) {
        if (userId != null && credentialMapper != null) {
            UserMediaCredentialEntity entity = find(userId, PROVIDER_BILIBILI_SESSDATA);
            if (entity != null && StringUtils.hasText(entity.getEncryptedValue())) {
                try {
                    String plain = decrypt(entity.getEncryptedValue());
                    if (StringUtils.hasText(plain)) {
                        return plain;
                    }
                } catch (Exception exception) {
                    log.warn("解密用户 {} 的 B 站凭据失败，回退系统配置", userId);
                }
            }
        }
        return StringUtils.hasText(mediaProperties.getBilibiliSessdata())
                ? normalizeSessdata(mediaProperties.getBilibiliSessdata())
                : null;
    }

    private UserMediaCredentialEntity find(Long userId, String provider) {
        return credentialMapper.selectOne(new LambdaQueryWrapper<UserMediaCredentialEntity>()
                .eq(UserMediaCredentialEntity::getUserId, userId)
                .eq(UserMediaCredentialEntity::getProvider, provider));
    }

    private String encrypt(String plainText) {
        try {
            byte[] iv = new byte[GCM_IV_BYTES];
            secureRandom.nextBytes(iv);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, aesKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            byte[] cipherBytes = cipher.doFinal(plainText.getBytes(StandardCharsets.UTF_8));
            byte[] combined = new byte[iv.length + cipherBytes.length];
            System.arraycopy(iv, 0, combined, 0, iv.length);
            System.arraycopy(cipherBytes, 0, combined, iv.length, cipherBytes.length);
            return Base64.getEncoder().encodeToString(combined);
        } catch (Exception exception) {
            throw new IllegalStateException("凭据加密失败", exception);
        }
    }

    private String decrypt(String encoded) {
        try {
            byte[] combined = Base64.getDecoder().decode(encoded);
            if (combined.length <= GCM_IV_BYTES) {
                return null;
            }
            byte[] iv = new byte[GCM_IV_BYTES];
            byte[] cipherBytes = new byte[combined.length - GCM_IV_BYTES];
            System.arraycopy(combined, 0, iv, 0, GCM_IV_BYTES);
            System.arraycopy(combined, GCM_IV_BYTES, cipherBytes, 0, cipherBytes.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, aesKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
            return new String(cipher.doFinal(cipherBytes), StandardCharsets.UTF_8);
        } catch (Exception exception) {
            throw new IllegalStateException("凭据解密失败", exception);
        }
    }

    static String normalizeSessdata(String raw) {
        if (!StringUtils.hasText(raw)) {
            return "";
        }
        String trimmed = raw.trim();
        for (String part : trimmed.split(";")) {
            String segment = part.trim();
            if (segment.regionMatches(true, 0, "SESSDATA=", 0, "SESSDATA=".length())) {
                return segment.substring("SESSDATA=".length()).trim();
            }
        }
        return trimmed;
    }

    static String maskTail(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        int len = value.length();
        if (len <= 4) {
            return "****";
        }
        return "****" + value.substring(len - 4);
    }

    private static SecretKeySpec deriveKey(String secret) {
        try {
            MessageDigest sha256 = MessageDigest.getInstance("SHA-256");
            byte[] keyBytes = sha256.digest((secret == null ? "lexiflow-default-key" : secret)
                    .getBytes(StandardCharsets.UTF_8));
            return new SecretKeySpec(keyBytes, "AES");
        } catch (Exception exception) {
            throw new IllegalStateException("初始化凭据密钥失败", exception);
        }
    }
}
