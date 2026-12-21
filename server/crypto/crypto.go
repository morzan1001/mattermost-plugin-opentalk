package crypto

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"io"
)

const (
	minSecretLen = 32
	keyLen       = 32 // AES-256
	keyInfo      = "mattermost-plugin-opentalk kv aes-256-gcm"
)

// ErrDecrypt means the ciphertext does not authenticate: another key, another aad, or tampering.
var ErrDecrypt = errors.New("ciphertext does not authenticate")

// Encrypt seals plaintext under a key derived from the whole secret. aad binds the ciphertext
// to its context (the KV key), so it cannot be copied onto another record.
func Encrypt(secret, plaintext, aad []byte) ([]byte, error) {
	gcm, err := newGCM(secret)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plaintext, aad), nil
}

func Decrypt(secret, ciphertext, aad []byte) ([]byte, error) {
	gcm, err := newGCM(secret)
	if err != nil {
		return nil, err
	}
	ns := gcm.NonceSize()
	if len(ciphertext) < ns {
		return nil, ErrDecrypt
	}
	plain, err := gcm.Open(nil, ciphertext[:ns], ciphertext[ns:], aad)
	if err != nil {
		return nil, ErrDecrypt
	}
	return plain, nil
}

func newGCM(secret []byte) (cipher.AEAD, error) {
	if len(secret) < minSecretLen {
		return nil, errors.New("secret must be at least 32 bytes")
	}
	key, err := hkdf.Key(sha256.New, secret, nil, keyInfo, keyLen)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}
