package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
)

func TestInferModelTypeAndBuildOpenAIModelCapabilities(t *testing.T) {
	assert.Equal(t, model.ModelTypeLLM, model.InferModelType("claude-sonnet-4-6", "", []string{"text"}, nil))
	assert.Equal(t, model.ModelTypeImage, model.InferModelType("gpt-image-1", "", []string{"image"}, nil))
	assert.Equal(t, model.ModelTypeImage, model.InferModelType("custom-draw-v1", "image", nil, nil))
	assert.Equal(t, model.ModelTypeVideo, model.InferModelType("sora-2", "", nil, nil))
	assert.Equal(t, model.ModelTypeVideo, model.InferModelType("veo-3", "", []string{"video"}, nil))
	assert.Equal(t, model.ModelTypeEmbedding, model.InferModelType("text-embedding-3-large", "", nil, nil))
	assert.Equal(t, model.ModelTypeRerank, model.InferModelType("bge-reranker-v2-m3", "", nil, nil))
	assert.Equal(t, model.ModelTypeAudio, model.InferModelType("tts-1-hd", "", nil, nil))
	assert.Equal(t, model.ModelTypeImage, model.InferModelType("my-custom-paint", "", nil, []constant.EndpointType{"image-generation"}))

	assert.Equal(t, []string{"text", "image", "audio"}, model.ParseModelModalities(`["audio","text","image","unknown"]`))
	assert.Equal(t, []string{"text", "video", "file"}, model.ParseModelModalities("file, text, video"))

	oai := buildOpenAIModel("gpt-image-1", map[string]string{"gpt-image-1": "openai"})
	assert.Equal(t, "gpt-image-1", oai.Id)
	assert.Equal(t, "openai", oai.OwnedBy)
	assert.Equal(t, model.ModelTypeImage, oai.ModelType)

	oaiVideo := buildOpenAIModel("sora-2", map[string]string{})
	assert.Equal(t, model.ModelTypeVideo, oaiVideo.ModelType)

	oaiEmbed := buildOpenAIModel("text-embedding-3-small", map[string]string{})
	assert.Equal(t, model.ModelTypeEmbedding, oaiEmbed.ModelType)
}
